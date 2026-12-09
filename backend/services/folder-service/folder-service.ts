import NotFoundError from "../../utils/NotFoundError";
import FileDB from "../../db/postgres/fileDB";
import FolderDB, {
  folderDepthError,
  MAX_FOLDER_DEPTH,
} from "../../db/postgres/folderDB";
import { FolderListQueryType } from "../../types/folder-types";
import BadRequestError from "../../utils/BadRequestError";
import ConflictError from "../../utils/ConflictError";
import { withUserTransaction } from "../../db/postgres/pool";
import { isValidId } from "../../db/ids";

const fileDB = new FileDB();
const folderDB = new FolderDB();

class FolderService {
  /**
   * Operations that read a user's folder tree or trash state, decide and
   * then write run in a transaction holding the user's tree lock (see
   * withUserTransaction), so they are atomic and serialized per user across
   * server processes. The *InTree names are kept for callers that already
   * run in one; the lock is re-entrant, so either can be called.
   */
  createFolder = (userID: string, name: string, parent: string) =>
    withUserTransaction(userID, () =>
      this.createFolderInTree(userID, name, parent)
    );

  createFolderInTree = async (userID: string, name: string, parent: string) => {
    if (parent !== "/") {
      const parentFolder = await folderDB.getFolderInfo(parent, userID);

      if (!parentFolder) throw new NotFoundError("Parent not found");
      if (parentFolder.trashed) {
        throw new BadRequestError(
          "Cannot create a folder inside a folder in the trash"
        );
      }
      // parentList holds "/" and the parent's ancestors: its length is the
      // parent's level, and the new folder is one below.
      if (parentFolder.parentList.length + 1 > MAX_FOLDER_DEPTH) {
        throw new BadRequestError(folderDepthError());
      }
      parent = parentFolder._id;
    }

    return folderDB.createFolder({ name, parent: parent || "/", owner: userID });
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
    withUserTransaction(userID, () => this.trashFolderInTree(userID, folderID));

  trashFolderInTree = async (userID: string, folderID: string) =>
    withUserTransaction(userID, async () => {
      const folder = await folderDB.getFolderInfo(folderID, userID);

      if (!folder) throw new NotFoundError("Trash Folder Not Found Error");

      // Already in the trash (itself or with an ancestor): nothing to do,
      // and its trash record must not be overwritten.
      if (folder.trashed) return folder;

      // The folder keeps its place in the tree, so restore can put it back.
      const date = new Date();
      await folderDB.trashFolderTree(folder._id, userID, date);
      await fileDB.trashFilesBelow(folder._id, userID, date);

      return folder;
    });

  /**
   * Where an item from the trash goes back to: its original parent when
   * that folder still exists and neither it nor a folder above it is in
   * the trash, else the root.
   */
  getRestoreLocation = async (userID: string, parentID: string) => {
    const root = { parent: "/", parentList: ["/"], parentName: null };
    if (!parentID || parentID === "/") return root;
    const parentFolder = await folderDB.getFolderInfo(parentID, userID);
    if (!parentFolder || parentFolder.trashed) return root;
    const parentList = [...parentFolder.parentList, parentFolder._id];
    if (await folderDB.anyTrashed(userID, parentList)) return root;
    return {
      parent: parentFolder._id,
      parentList,
      parentName: parentFolder.name as string | null,
    };
  };

  restoreFolder = (userID: string, folderID: string) =>
    withUserTransaction(userID, () => this.restoreFolderInTree(userID, folderID));

  /**
   * Takes a folder out of the trash with the part of its subtree that was
   * trashed with it, and puts it back where it was (or at the root), in one
   * transaction. A folder that is being deleted for good cannot be
   * restored (409).
   */
  restoreFolderInTree = async (userID: string, folderID: string) =>
    withUserTransaction(userID, async () => {
      const folder = await folderDB.getFolderInfo(folderID, userID);

      if (!folder) throw new NotFoundError("Restore Folder Not Found Error");
      if (folder.deleting) {
        throw new ConflictError("The folder is being deleted");
      }

      const location = await this.getRestoreLocation(userID, folder.parent);

      if (folder.trashed) {
        // A folder trashed by myDrive 4.0.x has no trashedAt; its
        // sub-folders and files then carry no record of which trash
        // operation they belong to.
        const legacy = !folder.trashedAt;
        // A folder restored from inside a trashed folder brings back the
        // part of its subtree that was trashed in the same operation.
        const operationID = folder.trashedWith || folder._id;
        await folderDB.restoreFoldersTrashedWith(
          folder._id,
          userID,
          legacy,
          operationID
        );
        await fileDB.restoreFilesTrashedWith(
          folder._id,
          userID,
          legacy,
          operationID
        );
        const restored = await folderDB.restoreFolder(folder._id, userID);
        if (restored.matchedCount === 0) {
          throw new ConflictError("The folder is being deleted");
        }
      }

      await folderDB.setParent(
        folder._id,
        userID,
        location.parent === "/" ? null : location.parent
      );

      const restored = (await folderDB.getFolderInfo(folder._id, userID))!;
      // 4.x wrote trashed: null on restore and its restore response showed it.
      if (folder.trashed) restored.trashed = null;

      return {
        folder: restored,
        parent: location.parent,
        parentName: location.parentName,
      };
    });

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
   * Resolves a move target: "/" or a folder of the user that is not in the
   * trash. Returns the target's id ("/" for the root) and the parentList an
   * item moved into it gets.
   */
  getMoveTarget = async (userID: string, parentID: string) => {
    if (parentID === "/") return { parent: "/", parentList: ["/"] };

    const target = await folderDB.getFolderInfo(parentID, userID);
    if (!target) throw new NotFoundError("Move Folder Not Found Error");
    if (target.trashed) {
      throw new BadRequestError("Cannot move items into a folder in the trash");
    }

    return { parent: target._id, parentList: [...target.parentList, target._id] };
  };

  /** Rejects moving a folder into itself or into one of its descendants. */
  checkFolderMove = (
    folderID: string,
    parentID: string,
    targetParentList: string[]
  ) => {
    const id = isValidId(folderID) ? folderID.toLowerCase() : folderID;
    const parent = isValidId(parentID) ? parentID.toLowerCase() : parentID;
    if (parent === id || targetParentList.includes(id)) {
      throw new BadRequestError("Cannot move a folder into itself");
    }
  };

  /**
   * Rejects a move that would put folders below the deepest level allowed
   * (MAX_FOLDER_DEPTH). A tree that is already deeper (imported data) may
   * still be moved to the same level or higher up.
   * `targetParentList` is the parentList an item moved into the target gets.
   */
  checkFolderDepth = async (
    userID: string,
    folder: { _id: string; parentList: string[] },
    targetParentList: string[]
  ) => {
    // Levels: a folder at the root is at level 1 (parentList ["/"]).
    const newLevel = targetParentList.length;
    if (newLevel <= folder.parentList.length) return;
    const height = await folderDB.subtreeHeight(
      userID,
      folder._id,
      MAX_FOLDER_DEPTH + 1
    );
    if (newLevel + height - 1 > MAX_FOLDER_DEPTH) {
      throw new BadRequestError(folderDepthError());
    }
  };

  moveFolder = (userID: string, folderID: string, parentID: string) =>
    withUserTransaction(userID, () =>
      this.moveFolderInTree(userID, folderID, parentID)
    );

  /**
   * Puts the folder under parentID. Its subtree moves with it: ancestry is
   * derived from parent links, so only the folder's own row changes. The
   * check that the target is not inside the folder reads the tree in the
   * same transaction, under the user's tree lock, so no concurrent move
   * (in any server process) can turn this into a cycle.
   */
  moveFolderInTree = async (
    userID: string,
    folderID: string,
    parentID: string
  ) =>
    withUserTransaction(userID, async () => {
      const folder = await folderDB.getFolderInfo(folderID, userID);

      if (!folder) throw new NotFoundError("Move Folder Not Found Error");

      const target = await this.getMoveTarget(userID, parentID);
      this.checkFolderMove(folder._id, target.parent, target.parentList);
      await this.checkFolderDepth(userID, folder, target.parentList);

      await folderDB.setParent(
        folder._id,
        userID,
        target.parent === "/" ? null : target.parent
      );

      return folderDB.getFolderInfo(folder._id, userID);
    });
}

export default FolderService;
