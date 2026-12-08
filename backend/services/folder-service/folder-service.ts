import InternalServerError from "../../utils/InternalServerError";
import NotFoundError from "../../utils/NotFoundError";
import FileDB from "../../db/mongoDB/fileDB";
import FolderDB from "../../db/mongoDB/folderDB";
import { FolderListQueryType } from "../../types/folder-types";
import UserDB from "../../db/mongoDB/userDB";
import BadRequestError from "../../utils/BadRequestError";
import { FolderInterface } from "../../models/folder-model";

type userAccessType = {
  _id: string;
  emailVerified: boolean;
  email: string;
  s3Enabled: boolean;
};

const fileDB = new FileDB();
const folderDB = new FolderDB();
const userDB = new UserDB();

class FolderService {
  createFolder = async (userID: string, name: string, parent: string) => {
    const newFolderParentList = [];
    if (parent !== "/") {
      const parentFolder = await folderDB.getFolderInfo(parent, userID);

      if (!parentFolder) throw new NotFoundError("Parent not found");
      if (parentFolder.trashed) {
        throw new BadRequestError(
          "Cannot create a folder inside a folder in the trash"
        );
      }
      newFolderParentList.push(
        ...parentFolder.parentList,
        parentFolder._id?.toString()
      );
    } else {
      newFolderParentList.push("/");
    }
    const newFolderData = {
      name,
      parent: parent || "/",
      parentList: newFolderParentList,
      owner: userID,
    };

    const folder = await folderDB.createFolder(newFolderData);

    if (!folder) throw new InternalServerError("Upload Folder Error");

    return folder;
  };

  getFolderInfo = async (userID: string, folderID: string) => {
    const currentFolder = await folderDB.getFolderInfo(folderID, userID);
    if (!currentFolder) throw new NotFoundError("Folder Info Not Found Error");
    return currentFolder;
  };

  getFolderList = async (queryData: FolderListQueryType, sortBy: string) => {
    const folderList = await folderDB.getFolderList(queryData, sortBy);

    if (!folderList) throw new NotFoundError("Folder List Not Found Error");

    return folderList;
  };

  renameFolder = async (userID: string, folderID: string, title: string) => {
    const folder = await folderDB.renameFolder(folderID, userID, title);

    if (!folder) throw new NotFoundError("Rename Folder Not Found");
  };

  trashFolder = async (userID: string, folderID: string) => {
    const folder = await folderDB.getFolderInfo(folderID, userID);

    if (!folder) throw new NotFoundError("Trash Folder Not Found Error");

    // Already in the trash (itself or with an ancestor): nothing to do, and
    // its trash record must not be overwritten.
    if (folder.trashed) return folder;

    // The folder keeps its place in the tree, so restore can put it back.
    const date = new Date();
    await folderDB.trashFolderTree(folderID, userID, date);
    await fileDB.trashFilesBelow(folderID, userID, date);

    return folder;
  };

  /**
   * Where an item from the trash goes back to: its original parent when
   * that folder still exists and is not in the trash itself, else the root.
   */
  getRestoreLocation = async (userID: string, parentID: string) => {
    const root = { parent: "/", parentList: ["/"], parentName: null };
    if (!parentID || parentID === "/") return root;
    const parentFolder = await folderDB.getFolderInfo(parentID, userID);
    if (!parentFolder || parentFolder.trashed) return root;
    const parentList = [
      ...parentFolder.parentList.map(String),
      parentFolder._id.toString(),
    ];
    if (await folderDB.anyTrashed(userID, parentList)) return root;
    return {
      parent: parentFolder._id.toString(),
      parentList,
      parentName: parentFolder.name as string | null,
    };
  };

  restoreFolder = async (userID: string, folderID: string) => {
    const folder = await folderDB.getFolderInfo(folderID, userID);

    if (!folder) throw new NotFoundError("Restore Folder Not Found Error");

    const location = await this.getRestoreLocation(userID, folder.parent);

    if (folder.trashed) {
      // A folder trashed by myDrive 4.0.x has no trashedAt; its sub-folders
      // and files then carry no record of which trash operation they
      // belong to.
      const legacy = !folder.trashedAt;
      // A folder restored from inside a trashed folder brings back the part
      // of its subtree that was trashed in the same operation.
      const operationID = folder.trashedWith || folderID;
      await folderDB.restoreFolder(folderID, userID);
      await folderDB.restoreFoldersTrashedWith(
        folderID,
        userID,
        legacy,
        operationID
      );
      await fileDB.restoreFilesTrashedWith(
        folderID,
        userID,
        legacy,
        operationID
      );
    }

    // Also repairs the ancestry of the subtree when it was stale.
    await this.relocateFolder(userID, folder, location.parent, location.parentList);

    const restored = await folderDB.getFolderInfo(folderID, userID);

    return {
      folder: restored!,
      parent: location.parent,
      parentName: location.parentName,
    };
  };

  getMoveFolderList = async (
    userID: string,
    parent?: string,
    search?: string,
    folderIDs?: string[]
  ) => {
    const folderList = await folderDB.getMoveFolderList(
      userID,
      parent,
      search,
      folderIDs
    );

    return folderList;
  };

  /**
   * Puts the folder under newParent and rewrites the ancestry (parentList)
   * of every folder and file below it, including those in the trash, so
   * the whole subtree stays consistent.
   */
  relocateFolder = async (
    userID: string,
    folder: FolderInterface,
    newParent: string,
    newParentList: string[]
  ) => {
    const folderID = folder._id.toString();
    const descendants = await folderDB.getDescendantFolders(userID, folderID);

    const folderUpdates = [
      { id: folderID, parent: newParent, parentList: newParentList },
    ];
    const fileUpdates = [
      { parent: folderID, parentList: [...newParentList, folderID].join(",") },
    ];

    for (const descendant of descendants) {
      const descendantID = descendant._id.toString();
      const currentList = descendant.parentList.map(String);
      const index = currentList.indexOf(folderID);
      const parentList = [
        ...newParentList,
        folderID,
        ...currentList.slice(index + 1),
      ];
      folderUpdates.push({
        id: descendantID,
        parent: descendant.parent,
        parentList,
      });
      fileUpdates.push({
        parent: descendantID,
        parentList: [...parentList, descendantID].join(","),
      });
    }

    await folderDB.setParentLists(userID, folderUpdates);
    await fileDB.setParentListsByParent(userID, fileUpdates);
  };

  /**
   * Resolves a move target: "/" or a folder of the user that is not in the
   * trash. Returns the parentList an item moved into it gets.
   */
  getMoveTarget = async (userID: string, parentID: string) => {
    if (parentID === "/") return { parentList: ["/"] };

    const target = await folderDB.getFolderInfo(parentID, userID);
    if (!target) throw new NotFoundError("Move Folder Not Found Error");
    if (target.trashed) {
      throw new BadRequestError("Cannot move items into a folder in the trash");
    }

    return {
      parentList: [...target.parentList.map(String), target._id.toString()],
    };
  };

  /** Rejects moving a folder into itself or into one of its descendants. */
  checkFolderMove = (
    folderID: string,
    parentID: string,
    targetParentList: string[]
  ) => {
    if (parentID === folderID || targetParentList.includes(folderID)) {
      throw new BadRequestError("Cannot move a folder into itself");
    }
  };

  moveFolder = async (userID: string, folderID: string, parentID: string) => {
    const folder = await folderDB.getFolderInfo(folderID, userID);

    if (!folder) throw new NotFoundError("Move Folder Not Found Error");

    const { parentList } = await this.getMoveTarget(userID, parentID);
    this.checkFolderMove(folderID, parentID, parentList);

    await this.relocateFolder(userID, folder, parentID, parentList);

    const updatedFolder = await folderDB.getFolderInfo(folderID, userID);

    return updatedFolder;
  };
}

export default FolderService;
