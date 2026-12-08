import NotAuthorizedError from "../../utils/NotAuthorizedError";
import NotFoundError from "../../utils/NotFoundError";
import env from "../../enviroment/env";
import jwt from "jsonwebtoken";
import Folder from "../../models/folder-model";
import sortBySwitch from "../../utils/sortBySwitch";
import FileDB from "../../db/mongoDB/fileDB";
import FolderDB from "../../db/mongoDB/folderDB";
import { UserInterface } from "../../models/user-model";
import { FileInterface } from "../../models/file-model";
import FolderService from "../folder-service/folder-service";
import { FileListQueryType } from "../../types/file-types";
import fs from "fs/promises";
import escapeRegExp from "../../utils/escapeRegExp";
import ConflictError from "../../utils/ConflictError";
import withUserLock from "../../utils/userLock";

const fileDB = new FileDB();
const folderDB = new FolderDB();
const folderService = new FolderService();

type userAccessType = {
  _id: string;
  emailVerified: boolean;
  email: string;
  s3Enabled: boolean;
};

/** An item of the *-multi endpoints (clients may send more fields). */
export type MultiItem = {
  type: "file" | "folder" | "quick-item";
  id: string;
};

export const filesOf = (items: MultiItem[]) =>
  items.filter((item) => item.type === "file" || item.type === "quick-item");

const foldersOf = (items: MultiItem[]) =>
  items.filter((item) => item.type === "folder");

/**
 * The folder items, shallowest first by their depth in the stored tree (the
 * client's copy of a folder is not used: clients send only type and id).
 * Folders that do not exist sort first and fail with 404 when handled.
 */
export const foldersShallowFirst = async (userID: string, items: MultiItem[]) => {
  const folders = foldersOf(items);
  const stored = await folderDB.getFoldersByIDs(
    userID,
    folders.map((item) => item.id)
  );
  const depth = new Map(
    stored.map((folder) => [folder._id.toString(), folder.parentList.length])
  );
  return folders.sort(
    (a, b) => (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0)
  );
};

/** The folder items, deepest first (see foldersShallowFirst). */
export const foldersDeepFirst = async (userID: string, items: MultiItem[]) =>
  (await foldersShallowFirst(userID, items)).reverse();

class MongoFileService {
  constructor() {}

  removePublicOneTimeLink = async (currentFile: FileInterface) => {
    const fileID = currentFile._id;
    if (!fileID) return;

    if (currentFile.metadata.linkType === "one") {
      await fileDB.removeOneTimePublicLink(fileID);
    }
  };

  removeLink = async (userID: string, fileID: string) => {
    const file = await fileDB.removeLink(fileID, userID);

    if (!file) throw new NotFoundError("Remove Link File Not Found Error");

    return file;
  };

  makePublic = async (userID: string, fileID: string) => {
    const token = jwt.sign({ _id: userID.toString() }, env.passwordAccess!);

    const file = await fileDB.makePublic(fileID, userID, token);

    if (!file) throw new NotFoundError("Make Public File Not Found Error");

    return { file, token };
  };

  getPublicInfo = async (fileID: string, tempToken: string) => {
    const file = await fileDB.getPublicInfo(fileID, tempToken);

    if (!file) throw new NotFoundError("Public Info Not Found");

    // A file in the trash is not shared (see getPublicFileData).
    if (
      !file.metadata.link ||
      file.metadata.link !== tempToken ||
      file.metadata.trashed
    ) {
      throw new NotAuthorizedError("Public Info Not Authorized");
    } else {
      return file;
    }
  };

  makeOneTimePublic = async (userID: string, fileID: string) => {
    const token = jwt.sign({ _id: userID.toString() }, env.passwordAccess!);

    const file = await fileDB.makeOneTimePublic(fileID, userID, token);

    if (!file) throw new NotFoundError("Make One Time Public Not Found Error");

    return { file, token };
  };

  getFileInfo = async (userID: string, fileID: string) => {
    let currentFile = await fileDB.getFileInfo(fileID, userID);

    if (!currentFile) throw new NotFoundError("Get File Info Not Found Error");

    return currentFile;
  };

  getQuickList = async (
    user: userAccessType | UserInterface,
    limit: number
  ) => {
    const userID = user._id;

    const quickList = await fileDB.getQuickList(userID.toString(), limit);

    if (!quickList) throw new NotFoundError("Quick List Not Found Error");

    return quickList;
  };

  getStorageUsage = async (userID: string) => {
    const myDrive = await fileDB.getStorageUsage(userID);
    let used = myDrive;
    let total: number | null = null;
    let system = 0;
    let free: number | null = null;

    if (env.dbType === "fs" && env.fsDirectory) {
      const storageStats = await fs.statfs(env.fsDirectory);
      total = storageStats.blocks * storageStats.bsize;
      used =
        (storageStats.blocks - storageStats.bavail) * storageStats.bsize;
      system = Math.max(0, used - myDrive);
      free = Math.max(0, total - used);
    }

    return { used, total, system, myDrive, free };
  };

  getList = async (
    queryData: FileListQueryType,
    sortBy: string,
    limit: number
  ) => {
    const fileList = await fileDB.getList(queryData, sortBy, limit);

    if (!fileList) throw new NotFoundError("File List Not Found");

    return fileList;
  };

  getSuggestedList = async (
    userID: string,
    searchQuery: any,
    trashMode: boolean,
    mediaMode: boolean
  ) => {
    searchQuery = new RegExp(escapeRegExp(String(searchQuery ?? "")), "i");

    const fileList = await fileDB.getFileSearchList(
      userID,
      searchQuery,
      trashMode,
      mediaMode
    );

    if (!fileList) throw new NotFoundError("Suggested List Not Found Error");

    if (mediaMode) {
      return {
        fileList,
        folderList: [],
      };
    }

    const folderList = await folderDB.getFolderSearchList(
      userID,
      searchQuery,
      trashMode
    );

    if (!folderList) throw new NotFoundError("Suggested List Not Found Error");

    return {
      fileList,
      folderList,
    };
  };

  // Operations that change where items are in the tree or whether they are
  // in the trash run under the user's lock (see utils/userLock.ts); the
  // *InTree variants are for callers that hold it already.

  trashFile = (userID: string, fileID: string) =>
    withUserLock(userID, () => this.trashFileInTree(userID, fileID));

  trashFileInTree = async (userID: string, fileID: string) => {
    const file = await fileDB.getFileInfo(fileID, userID);

    if (!file) throw new NotFoundError("Trash File Not Found Error");

    // Already in the trash (itself or with its folder): keep its record.
    if (file.metadata.trashed) return file;

    // The file keeps its place in the tree, so restore can put it back.
    const trashedFile = await fileDB.trashFile(fileID, userID, new Date());
    if (!trashedFile) throw new NotFoundError("Trash File Not Found Error");
    return trashedFile;
  };

  trashMulti = (userID: string, items: MultiItem[]) =>
    withUserLock(userID, async () => {
      // Folders first and shallowest first: an item selected together with
      // a folder above it then goes to the trash with that folder.
      for (const folder of await foldersShallowFirst(userID, items)) {
        await folderService.trashFolderInTree(userID, folder.id);
      }
      for (const file of filesOf(items)) {
        await this.trashFileInTree(userID, file.id);
      }
    });

  restoreFile = (userID: string, fileID: string) =>
    withUserLock(userID, () => this.restoreFileInTree(userID, fileID));

  restoreFileInTree = async (userID: string, fileID: string) => {
    const file = await fileDB.getFileInfo(fileID, userID);

    if (!file) throw new NotFoundError("Restore File Not Found Error");
    // Being deleted for good (empty trash or delete running): too late.
    if (file.metadata.deleting) {
      throw new ConflictError("The file is being deleted");
    }

    const location = await folderService.getRestoreLocation(
      userID,
      file.metadata.parent
    );

    // Not in the trash: nothing to restore, report where it is.
    if (!file.metadata.trashed) {
      return {
        file,
        parent: file.metadata.parent,
        parentName: location.parentName,
      };
    }

    const restoredFile = await fileDB.restoreFile(
      fileID,
      userID,
      location.parent,
      location.parentList.join(",")
    );
    // Claimed for deletion since it was read (by another server process).
    if (!restoredFile) throw new ConflictError("The file is being deleted");
    return {
      file: restoredFile,
      parent: location.parent,
      parentName: location.parentName,
    };
  };

  /**
   * Restores each item to where it was trashed from (see restoreFile and
   * FolderService.restoreFolder) and reports where each one went.
   */
  restoreMulti = (userID: string, items: MultiItem[]) =>
    withUserLock(userID, () => this.restoreMultiInTree(userID, items));

  private restoreMultiInTree = async (userID: string, items: MultiItem[]) => {
    const results: {
      id: string;
      type: "file" | "folder";
      parent: string;
      parentName: string | null;
    }[] = [];
    // Folders first and shallowest first, so that an item restored together
    // with the folder it was in goes back into that folder.
    for (const folder of await foldersShallowFirst(userID, items)) {
      const { parent, parentName } = await folderService.restoreFolderInTree(
        userID,
        folder.id
      );
      results.push({ id: folder.id, type: "folder", parent, parentName });
    }
    for (const file of filesOf(items)) {
      const { parent, parentName } = await this.restoreFileInTree(
        userID,
        file.id
      );
      results.push({ id: file.id, type: "file", parent, parentName });
    }
    return results;
  };

  renameFile = async (userID: string, fileID: string, title: string) => {
    const file = await fileDB.renameFile(fileID, userID, title);

    if (!file) throw new NotFoundError("Rename File Not Found Error");

    return file;
  };

  moveFile = (userID: string, fileID: string, parentID: string) =>
    withUserLock(userID, () => this.moveFileInTree(userID, fileID, parentID));

  moveFileInTree = async (userID: string, fileID: string, parentID: string) => {
    const file = await fileDB.getFileInfo(fileID, userID);

    if (!file) throw new NotFoundError("Move File Not Found Error");

    const { parentList } = await folderService.getMoveTarget(userID, parentID);

    const updatedFile = await fileDB.moveFile(
      fileID,
      userID,
      parentID,
      parentList.join(",")
    );

    if (!updatedFile) {
      throw new NotFoundError("Move Updated File Not Found Error");
    }

    return updatedFile;
  };

  moveMultiFiles = (userID: string, items: MultiItem[], parentID: string) =>
    withUserLock(userID, async () => {
      // Check the target and every folder before moving anything, so that a
      // rejected item does not leave the selection half moved.
      const { parentList } = await folderService.getMoveTarget(
        userID,
        parentID
      );
      const folderList = await foldersShallowFirst(userID, items);
      for (const folder of folderList) {
        folderService.checkFolderMove(folder.id, parentID, parentList);
      }

      for (const file of filesOf(items)) {
        await this.moveFileInTree(userID, file.id, parentID);
      }
      for (const folder of folderList) {
        await folderService.moveFolderInTree(userID, folder.id, parentID);
      }
    });
}

export default MongoFileService;
