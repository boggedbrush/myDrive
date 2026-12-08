import mongoose from "../connections/mongoose";
import { ObjectId } from "mongodb";
import { QueryFilter } from "mongoose";
import File, { FileInterface } from "../../models/file-model";
import { createFileQuery } from "../../utils/createQuery";
import { FileListQueryType } from "../../types/file-types";
import sortBySwitch from "../../utils/sortBySwitch";
import escapeRegExp from "../../utils/escapeRegExp";

/** Matches a comma-joined parentList that contains one of the ids. */
export const parentListElementRegex = (folderIDs: string[]) =>
  `(^|,)(${folderIDs.map(escapeRegExp).join("|")})(,|$)`;

class DbUtil {
  constructor() {}

  // READ

  getPublicFile = async (fileID: string) => {
    const file = await File.findOne({ _id: new ObjectId(fileID) });
    return file;
  };

  getPublicInfo = async (fileID: string, tempToken: string) => {
    const file = await File.findOne({
      _id: new ObjectId(fileID),
      "metadata.link": tempToken,
    });
    return file;
  };

  getFileInfo = async (fileID: string, userID: string) => {
    const file = await File.findOne({
      "metadata.owner": userID,
      _id: new ObjectId(fileID),
    });

    return file;
  };

  getQuickList = async (userID: string, limit: number) => {
    let query: any = {
      "metadata.owner": userID,
      "metadata.trashed": null,
      "metadata.processingFile": null,
    };

    const fileList = await File.find(query)
      .sort({ uploadDate: -1 })
      .limit(limit);

    return fileList;
  };

  getStorageUsage = async (userID: string) => {
    const [result] = await File.aggregate([
      { $match: { "metadata.owner": userID } },
      { $group: { _id: null, used: { $sum: "$length" } } },
    ]);

    return result?.used || 0;
  };

  getList = async (
    queryData: FileListQueryType,
    sortBy: string,
    limit: number
  ) => {
    const formattedSortBy = sortBySwitch(sortBy);

    const queryObj = createFileQuery(queryData);

    if (sortBy.includes("alp_")) {
      const fileList = await File.find(queryObj as QueryFilter<FileInterface>)
        .collation({ locale: "en", strength: 2 })
        .sort(formattedSortBy)
        .limit(limit);

      return fileList;
    } else {
      const fileList = await File.find(queryObj as QueryFilter<FileInterface>)
        .sort(formattedSortBy)
        .limit(limit);

      return fileList;
    }
  };

  getFileSearchList = async (
    userID: string,
    searchQuery: RegExp,
    trashMode: boolean,
    mediaMode: boolean
  ) => {
    let query: any = {
      "metadata.owner": userID,
      filename: searchQuery,
      "metadata.trashed": trashMode ? true : null,
      "metadata.processingFile": null,
    };

    if (mediaMode) query = { ...query, "metadata.hasThumbnail": true };

    const fileList = await File.find(query).limit(10);

    return fileList;
  };

  /**
   * Every file below any of the given folders, at any depth and in any
   * trash state. parentList is a comma-joined list of folder ids, matched
   * one element at a time.
   */
  getDescendantFiles = async (userID: string, folderIDs: string[]) => {
    if (!folderIDs.length) return [];
    const fileList = await File.find({
      "metadata.owner": userID,
      "metadata.parentList": { $regex: parentListElementRegex(folderIDs) },
    });

    return fileList;
  };

  getTrashedFiles = async (userID: string) => {
    const fileList = await File.find({
      "metadata.owner": userID,
      "metadata.trashed": true,
    });

    return fileList;
  };

  // UPDATE

  updateFileUploadedFile = async (
    fileID: string,
    userID: string,
    parent: string,
    parentList: string
  ) => {
    const file = await File.findOneAndUpdate(
      { _id: new ObjectId(fileID), "metadata.owner": userID },
      {
        $set: {
          "metadata.parent": parent,
          "metadata.parentList": parentList,
        },
        $unset: { "metadata.processingFile": null },
      },
      { returnDocument: "after" }
    );

    return file;
  };

  updateFolderUploadedFile = async (
    fileID: string,
    userID: string,
    parent: string,
    parentList: string
  ) => {
    const file = await File.findOneAndUpdate(
      { _id: new ObjectId(fileID), "metadata.owner": userID },
      {
        $set: {
          "metadata.parent": parent,
          "metadata.parentList": parentList,
        },
        $unset: { "metadata.processingFile": null },
      },
      { returnDocument: "after" }
    );

    return file;
  };

  setThumbnail = async (fileID: string, thumbnailID: string) => {
    const file = await File.findOneAndUpdate(
      { _id: new ObjectId(fileID), "metadata.hasThumbnail": false },
      {
        $set: {
          "metadata.hasThumbnail": true,
          "metadata.thumbnailID": thumbnailID,
        },
      },
      { returnDocument: "after" }
    );

    return file;
  };

  /**
   * Removes a one-time link; with `token`, only if the file still has that
   * link (not a newer one made since).
   */
  removeOneTimePublicLink = async (
    fileID: string | mongoose.Types.ObjectId,
    token?: string
  ) => {
    const file = await File.findOneAndUpdate(
      {
        _id: new ObjectId(fileID),
        ...(token === undefined
          ? {}
          : { "metadata.link": token, "metadata.linkType": "one" }),
      },
      {
        $unset: { "metadata.linkType": "", "metadata.link": "" },
      }
    );

    return file;
  };

  removeLink = async (fileID: string, userID: string) => {
    const file = await File.findOneAndUpdate(
      { _id: new ObjectId(fileID), "metadata.owner": userID },
      { $unset: { "metadata.linkType": "", "metadata.link": "" } },
      { returnDocument: "after" }
    );

    return file;
  };

  makePublic = async (fileID: string, userID: string, token: string) => {
    const file = await File.findOne({
      _id: new ObjectId(fileID),
      "metadata.owner": userID,
    });

    if (!file) return null;

    file.metadata.linkType = "public";
    file.metadata.link = token;

    await file.save();

    return file;
  };

  makeOneTimePublic = async (fileID: string, userID: string, token: string) => {
    const file = await File.findOne({
      _id: new ObjectId(fileID),
      "metadata.owner": userID,
    });

    if (!file) return null;

    file.metadata.linkType = "one";
    file.metadata.link = token;

    await file.save();

    return file;
  };

  /** Moves one file to the trash as a top-level trash item. */
  trashFile = async (fileID: string, userID: string, date: Date) => {
    const file = await File.findOneAndUpdate(
      { _id: new ObjectId(fileID), "metadata.owner": userID },
      {
        $set: { "metadata.trashed": true, "metadata.trashedAt": date },
        $unset: { "metadata.trashedWith": "" },
      },
      { returnDocument: "after" }
    );

    return file;
  };

  /** Takes one file out of the trash, into the given location. */
  restoreFile = async (
    fileID: string,
    userID: string,
    parent: string,
    parentList: string
  ) => {
    const file = await File.findOneAndUpdate(
      {
        _id: new ObjectId(fileID),
        "metadata.owner": userID,
        // Not once it is being deleted for good.
        "metadata.deleting": null,
      },
      {
        $set: {
          "metadata.trashed": null,
          "metadata.parent": parent,
          "metadata.parentList": parentList,
        },
        $unset: { "metadata.trashedAt": "", "metadata.trashedWith": "" },
      },
      { returnDocument: "after" }
    );

    return file;
  };

  /**
   * Moves every file below the folder that is not already in the trash to
   * the trash along with the folder.
   */
  trashFilesBelow = async (folderID: string, userID: string, date: Date) => {
    await File.updateMany(
      {
        "metadata.owner": userID,
        "metadata.parentList": { $regex: parentListElementRegex([folderID]) },
        "metadata.trashed": { $ne: true },
      },
      {
        $set: {
          "metadata.trashed": true,
          "metadata.trashedAt": date,
          "metadata.trashedWith": folderID,
        },
      }
    );
  };

  /**
   * Takes out of the trash the files that went there along with folderID
   * (see FolderDB.restoreFoldersTrashedWith for the legacy case).
   */
  restoreFilesTrashedWith = async (
    folderID: string,
    userID: string,
    legacy: boolean,
    operationID: string = folderID
  ) => {
    const query = {
      "metadata.owner": userID,
      "metadata.parentList": { $regex: parentListElementRegex([folderID]) },
      "metadata.trashed": true,
      "metadata.deleting": null,
      ...(legacy
        ? { "metadata.trashedAt": null }
        : { "metadata.trashedWith": operationID }),
    };
    await File.updateMany(query, {
      $set: { "metadata.trashed": null },
      $unset: { "metadata.trashedAt": "", "metadata.trashedWith": "" },
    });
  };

  /** Rewrites parentList of every file directly in each given folder. */
  setParentListsByParent = async (
    userID: string,
    updates: { parent: string; parentList: string }[]
  ) => {
    if (!updates.length) return;
    await File.bulkWrite(
      updates.map((update) => ({
        updateMany: {
          filter: {
            "metadata.owner": userID,
            "metadata.parent": update.parent,
          },
          update: { $set: { "metadata.parentList": update.parentList } },
        },
      }))
    );
  };

  renameFile = async (fileID: string, userID: string, title: string) => {
    const file = await File.findOne({
      _id: new ObjectId(fileID),
      "metadata.owner": userID,
    });

    if (!file) return null;

    file.filename = title;

    await file.save();

    return file;
  };

  moveFile = async (
    fileID: string | mongoose.Types.ObjectId,
    userID: string,
    parent: string,
    parentList: string
  ) => {
    const file = await File.findOne({
      _id: new ObjectId(fileID),
      "metadata.owner": userID,
    });

    if (!file) return null;

    file.metadata.parent = parent;
    file.metadata.parentList = parentList;

    await file.save();

    return file;
  };

  /**
   * Claims files for deletion: marks those of the given ids that are still
   * in the given trash state (trashed or not) with claimID, so that from now
   * on they cannot be restored (getClaimed lists them).
   */
  claimForDeletion = async (
    userID: string,
    fileIDs: string[],
    claimID: string,
    trashed: boolean
  ) => {
    if (!fileIDs.length) return;
    await File.updateMany(
      {
        "metadata.owner": userID,
        _id: { $in: fileIDs.map((id) => new ObjectId(id)) },
        "metadata.trashed": trashed ? true : { $ne: true },
      },
      { $set: { "metadata.deleting": claimID } }
    );
  };

  getClaimed = async (userID: string, claimID: string) => {
    return File.find({ "metadata.owner": userID, "metadata.deleting": claimID });
  };

  getClaimedIDs = async (userID: string, claimID: string) => {
    const rows = await File.find(
      { "metadata.owner": userID, "metadata.deleting": claimID },
      { _id: 1 }
    ).lean();
    return rows.map((row) => row._id.toString());
  };

  /** Gives up claims of claimID (on the given files, or on all of them). */
  releaseClaims = async (
    userID: string,
    claimID: string,
    fileIDs?: string[]
  ) => {
    await File.updateMany(
      {
        "metadata.owner": userID,
        "metadata.deleting": claimID,
        ...(fileIDs ? { _id: { $in: fileIDs.map((id) => new ObjectId(id)) } } : {}),
      },
      { $unset: { "metadata.deleting": "" } }
    );
  };

  // DELETE

  /** Removes the row of a file claimed with claimID (if still claimed). */
  deleteClaimedFile = async (fileID: string, userID: string, claimID: string) => {
    return File.deleteOne({
      _id: new ObjectId(fileID),
      "metadata.owner": userID,
      "metadata.deleting": claimID,
    });
  };

  deleteFile = async (fileID: string, userID: string) => {
    const result = await File.deleteOne({
      _id: new ObjectId(fileID),
      "metadata.owner": userID,
    });
    return result;
  };
}

export default DbUtil;
module.exports = DbUtil;
