import Folder, { FolderInterface } from "../../models/folder-model";
import { ObjectId } from "mongodb";
import { QueryFilter } from "mongoose";
import { FolderListQueryType } from "../../types/folder-types";
import { createFolderQuery } from "../../utils/createQuery";
import sortBySwitch from "../../utils/sortBySwitchFolder";
import escapeRegExp from "../../utils/escapeRegExp";

/**
 * Folder ids in parentList are stored as strings, but documents written by
 * older versions may hold ObjectIds; match both.
 */
// Typed any[]: the model declares parentList as string[], which is what new
// data holds; the ObjectId variant only exists to match older data.
const idVariants = (folderID: string): any[] =>
  ObjectId.isValid(folderID)
    ? [folderID, new ObjectId(folderID)]
    : [folderID];

class DbUtil {
  constructor() {}

  // READ

  getFolderSearchList = async (
    userID: string,
    searchQuery: RegExp,
    trashMode: boolean
  ) => {
    let query: any = {
      owner: userID,
      name: searchQuery,
      trashed: trashMode ? true : null,
    };

    const folderList = await Folder.find(query).limit(10);

    return folderList;
  };

  getFolderInfo = async (folderID: string, userID: string) => {
    const folder = await Folder.findOne({
      owner: userID,
      _id: new ObjectId(folderID),
    });

    return folder;
  };

  getFolderList = async (queryData: FolderListQueryType, sortBy: string) => {
    const query = createFolderQuery(queryData);

    const sortByQuery = sortBySwitch(sortBy);

    const folderList = await Folder.find(query as QueryFilter<FolderInterface>).sort(sortByQuery);

    return folderList;
  };

  getMoveFolderList = async (
    userID: string,
    parent = "/",
    search?: string,
    folderIDs?: string[]
  ) => {
    let query: any = {
      owner: userID,
    };

    // const idQuery = [];

    // if (currentParent && currentParent !== "/") {
    //   idQuery.push(currentParent);
    // }

    // if (folderID) {
    //   query.parentList = { $ne: folderID };
    //   idQuery.push(folderID);
    // }

    if (folderIDs && folderIDs.length > 0) {
      query._id = { $nin: folderIDs };
      query.parentList = { $nin: folderIDs };
    }

    // query._id = { $nin: idQuery };

    if (!search || search === "") {
      query.parent = parent;
    }

    if (search && search !== "") {
      query.name = new RegExp(escapeRegExp(search), "i");
    }

    query.trashed = null;

    const result = await Folder.find(query).sort({ createdAt: -1 });

    return result;
  };

  /** Every folder below folderID, at any depth and in any trash state. */
  getDescendantFolders = async (userID: string, folderID: string) => {
    const folderList = await Folder.find({
      owner: userID,
      parentList: { $in: idVariants(folderID) },
    });

    return folderList;
  };

  /** Every folder below any of folderIDs, at any depth. */
  getDescendantFoldersOfMany = async (userID: string, folderIDs: string[]) => {
    if (!folderIDs.length) return [];
    const folderList = await Folder.find({
      owner: userID,
      parentList: { $in: folderIDs.flatMap(idVariants) },
    });

    return folderList;
  };

  getTrashedFolders = async (userID: string) => {
    const folderList = await Folder.find({ owner: userID, trashed: true });
    return folderList;
  };

  /** True when any of the given folders is in the trash. */
  anyTrashed = async (userID: string, folderIDs: string[]) => {
    const ids = folderIDs.filter((id) => ObjectId.isValid(id) && id !== "/");
    if (!ids.length) return false;
    const count = await Folder.countDocuments({
      owner: userID,
      _id: { $in: ids.map((id) => new ObjectId(id)) },
      trashed: true,
    });
    return count > 0;
  };

  // UPDATE

  moveFolder = async (
    folderID: string,
    userID: string,
    parent: string,
    parentList: string[]
  ) => {
    const folder = await Folder.findOne({
      _id: new ObjectId(folderID),
      owner: userID,
    });

    if (!folder) return null;

    folder.parent = parent;
    folder.parentList = parentList;

    await folder.save();

    return folder;
  };

  renameFolder = async (folderID: string, userID: string, title: string) => {
    const folder = await Folder.findOne({
      _id: new ObjectId(folderID),
      owner: userID,
    });

    if (!folder) return null;

    folder.name = title;

    await folder.save();

    return folder;
  };

  /**
   * Moves the folder to the trash as a top-level trash item and every
   * folder below it that is not already in the trash along with it.
   */
  trashFolderTree = async (folderID: string, userID: string, date: Date) => {
    await Folder.updateOne(
      { _id: new ObjectId(folderID), owner: userID },
      { $set: { trashed: true, trashedAt: date }, $unset: { trashedWith: "" } }
    );
    await Folder.updateMany(
      {
        owner: userID,
        parentList: { $in: idVariants(folderID) },
        trashed: { $ne: true },
      },
      { $set: { trashed: true, trashedAt: date, trashedWith: folderID } }
    );
  };

  /** Takes one folder out of the trash. */
  restoreFolder = async (folderID: string, userID: string) => {
    return Folder.updateOne(
      // Not once it is being deleted for good.
      { _id: new ObjectId(folderID), owner: userID, deleting: null },
      { $set: { trashed: null }, $unset: { trashedAt: "", trashedWith: "" } }
    );
  };

  /**
   * Takes out of the trash the folders below folderID that went there in
   * the same trash operation as it (trashedWith === operationID: folderID
   * itself when it was trashed directly, or the ancestor it was trashed
   * with). For a folder trashed by myDrive 4.0.x (no trashedAt), that is
   * every trashed folder below it that carries no trash record of its own.
   */
  restoreFoldersTrashedWith = async (
    folderID: string,
    userID: string,
    legacy: boolean,
    operationID: string = folderID
  ) => {
    const query = {
      owner: userID,
      parentList: { $in: idVariants(folderID) },
      trashed: true,
      deleting: null,
      ...(legacy ? { trashedAt: null } : { trashedWith: operationID }),
    };
    await Folder.updateMany(query, {
      $set: { trashed: null },
      $unset: { trashedAt: "", trashedWith: "" },
    });
  };

  /** Rewrites the parentList of many folders in one round trip. */
  setParentLists = async (
    userID: string,
    updates: { id: string; parent?: string; parentList: string[] }[]
  ) => {
    if (!updates.length) return;
    await Folder.bulkWrite(
      updates.map((update) => ({
        updateOne: {
          // With `parent`: only while the folder is still where it was read
          // (a concurrent move of it wins; its own rewrite applies). The
          // parent field itself is never rewritten here, so a stale read
          // cannot undo such a move.
          filter: {
            _id: new ObjectId(update.id),
            owner: userID,
            ...(update.parent ? { parent: update.parent } : {}),
          },
          update: { $set: { parentList: update.parentList } },
        },
      }))
    );
  };

  /**
   * Moves one folder to a new parent only if its parent is still
   * expectedParent (see FolderService.relocateFolder). Returns whether it
   * was moved.
   */
  setParentIf = async (
    folderID: string,
    userID: string,
    expectedParent: string,
    parent: string,
    parentList: string[]
  ) => {
    const result = await Folder.updateOne(
      { _id: new ObjectId(folderID), owner: userID, parent: expectedParent },
      { $set: { parent, parentList } }
    );
    return result.matchedCount === 1;
  };

  /** The parent field of a folder, or null when it does not exist. */
  getParentOf = async (folderID: string, userID: string) => {
    if (!ObjectId.isValid(folderID)) return null;
    const folder = await Folder.findOne(
      { _id: new ObjectId(folderID), owner: userID },
      { parent: 1 }
    ).lean();
    return folder ? String(folder.parent) : null;
  };

  getFoldersByIDs = async (userID: string, folderIDs: string[]) => {
    const ids = folderIDs.filter((id) => ObjectId.isValid(id));
    if (!ids.length) return [];
    return Folder.find({
      owner: userID,
      _id: { $in: ids.map((id) => new ObjectId(id)) },
    });
  };

  /** See FileDB.claimForDeletion. */
  claimForDeletion = async (
    userID: string,
    folderIDs: string[],
    claimID: string,
    trashed: boolean
  ) => {
    if (!folderIDs.length) return;
    await Folder.updateMany(
      {
        owner: userID,
        _id: { $in: folderIDs.map((id) => new ObjectId(id)) },
        trashed: trashed ? true : { $ne: true },
      },
      { $set: { deleting: claimID } }
    );
  };

  getClaimedIDs = async (userID: string, claimID: string) => {
    const rows = await Folder.find(
      { owner: userID, deleting: claimID },
      { _id: 1 }
    ).lean();
    return rows.map((row) => row._id.toString());
  };

  releaseClaims = async (
    userID: string,
    claimID: string,
    folderIDs?: string[]
  ) => {
    await Folder.updateMany(
      {
        owner: userID,
        deleting: claimID,
        ...(folderIDs
          ? { _id: { $in: folderIDs.map((id) => new ObjectId(id)) } }
          : {}),
      },
      { $unset: { deleting: "" } }
    );
  };

  /** Removes the given folders that are still claimed with claimID. */
  deleteClaimed = async (
    userID: string,
    claimID: string,
    folderIDs: string[]
  ) => {
    if (!folderIDs.length) return;
    await Folder.deleteMany({
      owner: userID,
      deleting: claimID,
      _id: { $in: folderIDs.map((id) => new ObjectId(id)) },
    });
  };

  // CREATE

  createFolder = async (folderData: {
    name: string;
    parent: string;
    parentList: string[];
    owner: string;
  }) => {
    const folder = new Folder(folderData);

    await folder.save();

    return folder;
  };

  // DELETE

  deleteFolder = async (folderID: string, userID: string) => {
    const result = await Folder.deleteOne({
      _id: new ObjectId(folderID),
      owner: userID,
    });
    return result;
  };

  deleteFoldersByIDs = async (folderIDs: string[], userID: string) => {
    if (!folderIDs.length) return;
    await Folder.deleteMany({
      owner: userID,
      _id: { $in: folderIDs.map((id) => new ObjectId(id)) },
    });
  };
}

export default DbUtil;
