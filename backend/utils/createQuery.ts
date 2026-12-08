import { ObjectId } from "mongodb";
import { FileListQueryType } from "../types/file-types";
import { FolderListQueryType } from "../types/folder-types";
import escapeRegExp from "./escapeRegExp";

/**
 * Which trashed items a trash listing shows.
 *
 * At the top of the trash: the items that were trashed themselves (they
 * have trashedAt and no trashedWith). Items trashed by myDrive 4.0.x carry
 * no trash record; that version moved a trashed item to the root, so those
 * are the trashed items whose parent is "/".
 *
 * Inside a trashed folder: its trashed children, except those that were
 * trashed separately (they are listed at the top of the trash instead), so
 * every trashed item is listed exactly once.
 */
const trashRootCondition = (prefix: string) => ({
  [`${prefix}trashedWith`]: null,
  $or: [{ [`${prefix}trashedAt`]: { $ne: null } }, { [`${prefix}parent`]: "/" }],
});

const trashFolderCondition = (prefix: string, parent: string) => ({
  [`${prefix}parent`]: parent,
  $or: [
    { [`${prefix}trashedWith`]: { $ne: null } },
    { [`${prefix}trashedAt`]: null },
  ],
});

export interface FileQueryInterface {
  "metadata.owner": ObjectId | string;
  "metadata.parent"?: string;
  filename?:
    | string
    | RegExp
    | {
        $lt?: string;
        $gt?: string;
      };
  uploadDate?: {
    $lt?: Date;
    $gt?: Date;
  };
  "metadata.personalFile"?: boolean | null;
  "metadata.trashed"?: boolean | null;
  "metadata.hasThumbnail"?: boolean | null;
  "metadata.isVideo"?: boolean | null;
  "metadata.processingFile"?: boolean | null;
  [key: string]: unknown;
}

export const createFileQuery = ({
  userID,
  search,
  parent,
  startAtDate,
  startAtName,
  trashMode,
  mediaMode,
  sortBy,
  mediaFilter,
  allFiles,
}: FileListQueryType) => {
  const query: FileQueryInterface = { "metadata.owner": userID };

  if (search && search !== "") {
    query["filename"] = new RegExp(escapeRegExp(search), "i");
  } else if (!mediaMode && !allFiles) {
    if (trashMode) {
      Object.assign(
        query,
        parent === "/"
          ? trashRootCondition("metadata.")
          : trashFolderCondition("metadata.", parent)
      );
    } else {
      query["metadata.parent"] = parent;
    }
  }

  if (sortBy === "date_desc" && startAtDate) {
    query.uploadDate = { $lt: new Date(startAtDate) };
  } else if (sortBy === "date_asc" && startAtDate) {
    query.uploadDate = { $gt: new Date(startAtDate) };
  } else if (sortBy === "alp_desc" && startAtName) {
    query.filename = { $lt: startAtName };
  } else if (sortBy === "alp_asc" && startAtName) {
    query.filename = { $gt: startAtName };
  }

  if (trashMode) {
    query["metadata.trashed"] = true;
  } else {
    query["metadata.trashed"] = null;
  }

  if (mediaMode) {
    query["metadata.hasThumbnail"] = true;

    if (mediaFilter === "photos") {
      query["metadata.isVideo"] = false;
    } else if (mediaFilter === "videos") {
      query["metadata.isVideo"] = true;
    }
  }

  query["metadata.processingFile"] = null;

  return query;
};

export interface FolderQueryInterface {
  owner: ObjectId | string;
  parent?: string;
  name?: string | RegExp;
  trashed?: boolean | null;
  [key: string]: unknown;
}

export const createFolderQuery = ({
  userID,
  search,
  parent,
  trashMode,
}: FolderListQueryType) => {
  const query: FolderQueryInterface = { owner: userID };

  if (search && search !== "") {
    query["name"] = new RegExp(escapeRegExp(search), "i");
  } else if (trashMode) {
    Object.assign(
      query,
      parent === "/" ? trashRootCondition("") : trashFolderCondition("", parent)
    );
  } else {
    query["parent"] = parent;
  }

  if (trashMode) {
    query["trashed"] = true;
  } else {
    query["trashed"] = null;
  }

  return query;
};
