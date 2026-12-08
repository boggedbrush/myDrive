import InternalServerError from "../../utils/InternalServerError";
import NotFoundError from "../../utils/NotFoundError";
import FileDB from "../../db/mongoDB/fileDB";
import FolderDB from "../../db/mongoDB/folderDB";
import { FolderListQueryType } from "../../types/folder-types";
import UserDB from "../../db/mongoDB/userDB";
import BadRequestError from "../../utils/BadRequestError";
import { FolderInterface } from "../../models/folder-model";
import ConflictError from "../../utils/ConflictError";
import withUserLock from "../../utils/userLock";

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
  /**
   * Operations that change a user's folder tree run under the user's lock
   * (see utils/userLock.ts); the *InTree variants are for callers that hold
   * it already.
   */
  createFolder = (userID: string, name: string, parent: string) =>
    withUserLock(userID, () => this.createFolderInTree(userID, name, parent));

  createFolderInTree = async (userID: string, name: string, parent: string) => {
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

  trashFolder = (userID: string, folderID: string) =>
    withUserLock(userID, () => this.trashFolderInTree(userID, folderID));

  trashFolderInTree = async (userID: string, folderID: string) => {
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

  restoreFolder = (userID: string, folderID: string) =>
    withUserLock(userID, () => this.restoreFolderInTree(userID, folderID));

  /**
   * Takes a folder out of the trash with the part of its subtree that was
   * trashed with it, and puts it back where it was (or at the root).
   *
   * The steps are ordered so that a failure midway leaves nothing that is
   * both invisible and deletable: the subtree comes back first (while the
   * folder is still in the trash, still listed there, and items that are
   * back keep it from being deleted by empty-trash), the folder itself
   * after that, and its place in the tree last. Running the restore again
   * finishes an interrupted one. A folder that is being deleted for good
   * cannot be restored (409).
   */
  restoreFolderInTree = async (userID: string, folderID: string) => {
    const folder = await folderDB.getFolderInfo(folderID, userID);

    if (!folder) throw new NotFoundError("Restore Folder Not Found Error");
    if (folder.deleting) throw new ConflictError("The folder is being deleted");

    const location = await this.getRestoreLocation(userID, folder.parent);

    if (folder.trashed) {
      // A folder trashed by myDrive 4.0.x has no trashedAt; its sub-folders
      // and files then carry no record of which trash operation they
      // belong to.
      const legacy = !folder.trashedAt;
      // A folder restored from inside a trashed folder brings back the part
      // of its subtree that was trashed in the same operation.
      const operationID = folder.trashedWith || folderID;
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
      const restored = await folderDB.restoreFolder(folderID, userID);
      if (restored.matchedCount === 0) {
        throw new ConflictError("The folder is being deleted");
      }
    }

    // Also repairs the ancestry of the subtree when it was stale.
    await this.relocateFolder(
      userID,
      folder,
      location.parent,
      location.parentList
    );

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
   *
   * Guard against concurrent moves beyond this process (the per-user lock
   * covers one process only): the folder's own parent is changed only if it
   * is still the one that was read, and afterwards the new parent's chain of
   * parents (read from the database) is walked up to the root. If that
   * chain reaches the folder itself, another move made this one a move into
   * its own subtree, which would cut both off from the tree: the folder's
   * parent is set back and the move is refused. The subtree's parentLists
   * are rewritten only after that check.
   */
  relocateFolder = async (
    userID: string,
    folder: FolderInterface,
    newParent: string,
    newParentList: string[]
  ) => {
    const folderID = folder._id.toString();
    const oldParent = String(folder.parent);
    const oldParentList = folder.parentList.map(String);

    const moved = await folderDB.setParentIf(
      folderID,
      userID,
      oldParent,
      newParent,
      newParentList
    );
    if (!moved) {
      throw new ConflictError(
        "The folder was moved at the same time; reload and try again"
      );
    }

    if (await this.isInSubtreeOf(userID, newParent, folderID)) {
      await folderDB.setParentIf(
        folderID,
        userID,
        newParent,
        oldParent,
        oldParentList
      );
      throw new BadRequestError("Cannot move a folder into itself");
    }

    const descendants = await folderDB.getDescendantFolders(userID, folderID);

    const folderUpdates: { id: string; parent?: string; parentList: string[] }[] =
      [];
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
   * Whether folderID is startID or one of its ancestors, following the
   * parent fields stored in the database (not the parentLists, which a
   * concurrent move may not have rewritten yet).
   */
  isInSubtreeOf = async (userID: string, startID: string, folderID: string) => {
    const seen = new Set<string>();
    let current: string | null = startID;
    while (current && current !== "/" && !seen.has(current)) {
      if (current === folderID) return true;
      seen.add(current);
      current = await folderDB.getParentOf(current, userID);
    }
    return false;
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

  moveFolder = (userID: string, folderID: string, parentID: string) =>
    withUserLock(userID, () =>
      this.moveFolderInTree(userID, folderID, parentID)
    );

  moveFolderInTree = async (
    userID: string,
    folderID: string,
    parentID: string
  ) => {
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
