import { query } from "./pool";
import { newId, parseId, requestString, validIds, InvalidRequestDataError } from "../ids";
import { FileDoc, validFileName } from "../../models/file-model";
import { FileListQueryType } from "../../types/file-types";
import {
  folderChains,
  parentListOf,
  parentCondition,
  subtreeCTE,
  TRASH_FOLDER_CONDITION,
  TRASH_ROOT_CONDITION,
} from "./folderDB";
import { likeContains } from "./search";

export type FileRow = {
  id: string;
  owner_id: string;
  parent_id: string | null;
  filename: string;
  length: number;
  chunk_size: number | null;
  upload_date: Date;
  size: number;
  iv: Buffer;
  has_thumbnail: boolean;
  is_video: boolean;
  thumbnail_id: string | null;
  link_type: "one" | "public" | null;
  link: string | null;
  file_path: string | null;
  s3_id: string | null;
  trashed: boolean;
  trashed_at: Date | null;
  trashed_with: string | null;
  processing_file: boolean;
  deleting: string | null;
};

export const FILE_COLUMNS = `id, owner_id, parent_id, filename, length, chunk_size,
  upload_date, size, iv, has_thumbnail, is_video, thumbnail_id, link_type, link,
  file_path, s3_id, trashed, trashed_at, trashed_with, processing_file, deleting`;

const PREFIXED_FILE_COLUMNS = FILE_COLUMNS.replace(/(\w+)/g, "f.$1");

/** File rows as documents, with their parentList derived. */
export const toFileDocs = async (rows: FileRow[]) => {
  const chains = await folderChains(
    rows.flatMap((row) => (row.parent_id ? [row.parent_id] : []))
  );
  return rows.map((row) => {
    const metadata: FileDoc["metadata"] = {
      owner: row.owner_id,
      parent: row.parent_id ?? "/",
      parentList: parentListOf(
        row.parent_id ? chains.get(row.parent_id) : undefined
      ).join(","),
      hasThumbnail: row.has_thumbnail,
      isVideo: row.is_video,
      thumbnailID: row.thumbnail_id ?? "",
      size: row.size,
      IV: row.iv,
    };
    if (row.trashed) metadata.trashed = true;
    if (row.link_type) metadata.linkType = row.link_type;
    if (row.link) metadata.link = row.link;
    if (row.file_path !== null) metadata.filePath = row.file_path;
    if (row.s3_id !== null) metadata.s3ID = row.s3_id;
    if (row.trashed_at) metadata.trashedAt = row.trashed_at;
    if (row.trashed_with) metadata.trashedWith = row.trashed_with;
    if (row.processing_file) metadata.processingFile = true;
    if (row.deleting) metadata.deleting = row.deleting;
    return new FileDoc({
      _id: row.id,
      length: row.length,
      chunkSize: row.chunk_size ?? undefined,
      uploadDate: row.upload_date,
      filename: row.filename,
      metadata,
    });
  });
};

const oneFile = async (rows: FileRow[]) =>
  rows.length ? (await toFileDocs(rows))[0] : null;

const LISTED = "NOT f.trashed AND NOT f.processing_file";

let lastUploadDate = 0;

/**
 * The upload date of a new file: now, but always at least 1 ms after the
 * previous one given out by this process. Date-sorted listings are paged
 * with the upload date of the last file seen (startAtDate; the API carries
 * no id to break ties), so two files with the same date at a page boundary
 * would make the next page skip one. A folder upload inserts its files
 * within a few milliseconds; with distinct dates every page continues
 * exactly where the previous one ended. (Files uploaded in the same
 * millisecond through two server processes can still tie.)
 */
export const nextUploadDate = () => {
  lastUploadDate = Math.max(Date.now(), lastUploadDate + 1);
  return new Date(lastUploadDate);
};

/** A date from a list cursor; an unreadable one is a 400, as in 4.x. */
const cursorDate = (value: unknown) => {
  const date = new Date(requestString(value));
  if (Number.isNaN(date.getTime())) throw new InvalidRequestDataError();
  return date;
};

class FileDB {
  // READ

  getPublicFile = async (fileID: unknown) => {
    const id = parseId(fileID);
    if (!id) return null;
    const { rows } = await query<FileRow>(
      `SELECT ${FILE_COLUMNS} FROM files WHERE id = $1`,
      [id]
    );
    return oneFile(rows);
  };

  getPublicInfo = async (fileID: unknown, tempToken: unknown) => {
    const id = parseId(fileID);
    if (!id) return null;
    const { rows } = await query<FileRow>(
      `SELECT ${FILE_COLUMNS} FROM files WHERE id = $1 AND link = $2`,
      [id, requestString(tempToken)]
    );
    return oneFile(rows);
  };

  getFileInfo = async (fileID: unknown, userID: string) => {
    const id = parseId(fileID);
    if (!id) return null;
    const { rows } = await query<FileRow>(
      `SELECT ${FILE_COLUMNS} FROM files WHERE id = $1 AND owner_id = $2`,
      [id, userID]
    );
    return oneFile(rows);
  };

  getQuickList = async (userID: string, limit: number) => {
    const { rows } = await query<FileRow>(
      `SELECT ${PREFIXED_FILE_COLUMNS} FROM files f
        WHERE f.owner_id = $1 AND ${LISTED}
        ORDER BY f.upload_date DESC, f.id DESC LIMIT $2`,
      [userID, limit]
    );
    return toFileDocs(rows);
  };

  /** Bytes stored for the user (every file, in the trash or not). */
  getStorageUsage = async (userID: string) => {
    const { rows } = await query<{ used: number }>(
      "SELECT COALESCE(sum(length), 0)::bigint AS used FROM files WHERE owner_id = $1",
      [userID]
    );
    return rows[0].used;
  };

  /**
   * A page of a file listing: a folder (or the trash, the media gallery,
   * search results, all files), sorted, after the cursor (startAtDate or
   * startAtName, for the matching sort).
   */
  getList = async (
    {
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
    }: FileListQueryType,
    sortByParam: string,
    limit: number
  ) => {
    const params: unknown[] = [userID];
    const where = ["f.owner_id = $1"];
    const add = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };

    if (search && search !== "") {
      where.push(
        `mydrive_search_key(f.filename) LIKE mydrive_search_key(${add(
          likeContains(requestString(search))
        )})`
      );
    } else if (!mediaMode && !allFiles) {
      const prefixed = (condition: string) =>
        condition.replace(/\b(trashed_with|trashed_at|parent_id)\b/g, "f.$1");
      if (trashMode && parent === "/") {
        where.push(prefixed(TRASH_ROOT_CONDITION));
      } else {
        where.push(parentCondition(parent, "f.parent_id", add));
        if (trashMode) where.push(prefixed(TRASH_FOLDER_CONDITION));
      }
    }

    // File names sort case-insensitively for the alphabetical sorts (4.x
    // used the collation { locale: "en", strength: 2 } for those only).
    const sortName = sortByParam.includes("alp_")
      ? "f.filename COLLATE mydrive_name_ci"
      : `f.filename COLLATE "C"`;

    if (sortBy === "date_desc" && startAtDate) {
      where.push(`f.upload_date < ${add(cursorDate(startAtDate))}`);
    } else if (sortBy === "date_asc" && startAtDate) {
      where.push(`f.upload_date > ${add(cursorDate(startAtDate))}`);
    } else if (sortBy === "alp_desc" && startAtName) {
      where.push(`${sortName} < ${add(requestString(startAtName))}`);
    } else if (sortBy === "alp_asc" && startAtName) {
      where.push(`${sortName} > ${add(requestString(startAtName))}`);
    }

    where.push(trashMode ? "f.trashed" : "NOT f.trashed");

    if (mediaMode) {
      where.push("f.has_thumbnail");
      if (mediaFilter === "photos") where.push("NOT f.is_video");
      else if (mediaFilter === "videos") where.push("f.is_video");
    }

    where.push("NOT f.processing_file");

    let order: string;
    switch (sortByParam) {
      case "date_desc":
        order = "f.upload_date DESC, f.id DESC";
        break;
      case "date_asc":
        order = "f.upload_date ASC, f.id ASC";
        break;
      case "alp_desc":
        order = `${sortName} DESC, f.id DESC`;
        break;
      case "size_desc":
        order = "f.size DESC, f.id DESC";
        break;
      default:
        order = `${sortName} ASC, f.id ASC`;
    }

    const { rows } = await query<FileRow>(
      `SELECT ${PREFIXED_FILE_COLUMNS} FROM files f
        WHERE ${where.join(" AND ")}
        ORDER BY ${order} LIMIT ${add(limit)}`,
      params
    );
    return toFileDocs(rows);
  };

  getFileSearchList = async (
    userID: string,
    search: string,
    trashMode: boolean,
    mediaMode: boolean
  ) => {
    const { rows } = await query<FileRow>(
      `SELECT ${PREFIXED_FILE_COLUMNS} FROM files f
        WHERE f.owner_id = $1
          AND mydrive_search_key(f.filename) LIKE mydrive_search_key($2)
          AND ${trashMode ? "f.trashed" : "NOT f.trashed"}
          AND NOT f.processing_file
          ${mediaMode ? "AND f.has_thumbnail" : ""}
        ORDER BY f.id LIMIT 10`,
      [userID, likeContains(search)]
    );
    return toFileDocs(rows);
  };

  /**
   * Every file in or below any of the given folders, at any depth and in
   * any trash state.
   */
  getDescendantFiles = async (userID: string, folderIDs: string[]) => {
    const roots = validIds(folderIDs);
    if (!roots.length) return [];
    const { rows } = await query<FileRow>(
      `WITH RECURSIVE ${subtreeCTE("$1", "$2")}
       SELECT ${PREFIXED_FILE_COLUMNS} FROM files f
        WHERE f.owner_id = $1 AND f.parent_id IN (SELECT id FROM subtree)
        ORDER BY f.id`,
      [userID, roots]
    );
    return toFileDocs(rows);
  };

  getTrashedFiles = async (userID: string) => {
    const { rows } = await query<FileRow>(
      `SELECT ${FILE_COLUMNS} FROM files WHERE owner_id = $1 AND trashed ORDER BY id`,
      [userID]
    );
    return toFileDocs(rows);
  };

  getClaimed = async (userID: string, claimID: string) => {
    const { rows } = await query<FileRow>(
      `SELECT ${FILE_COLUMNS} FROM files WHERE owner_id = $1 AND deleting = $2 ORDER BY id`,
      [userID, claimID]
    );
    return toFileDocs(rows);
  };

  getClaimedIDs = async (userID: string, claimID: string) => {
    const { rows } = await query<{ id: string }>(
      "SELECT id FROM files WHERE owner_id = $1 AND deleting = $2",
      [userID, claimID]
    );
    return rows.map((row) => row.id);
  };

  // CREATE

  /** Inserts the row of an uploaded file. */
  createFile = async (fields: {
    owner: string;
    parent: string;
    filename: string;
    length: number;
    size: number;
    IV: Buffer;
    isVideo: boolean;
    filePath?: string;
    s3ID?: string;
  }) => {
    if (!validFileName(fields.filename)) {
      throw new Error(
        "Filename is required and length must be greater than 0 and 256 characters max"
      );
    }
    const { rows } = await query<FileRow>(
      `INSERT INTO files (id, owner_id, parent_id, filename, length, upload_date, size,
                          iv, has_thumbnail, is_video, file_path, s3_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, $9, $10, $11)
       RETURNING ${FILE_COLUMNS}`,
      [
        newId(),
        fields.owner,
        fields.parent === "/" ? null : fields.parent,
        fields.filename,
        fields.length,
        nextUploadDate(),
        fields.size,
        fields.IV,
        fields.isVideo,
        fields.filePath ?? null,
        fields.s3ID ?? null,
      ]
    );
    return (await oneFile(rows))!;
  };

  // UPDATE

  /** Attaches an image thumbnail unless the file has one already. */
  setThumbnail = async (fileID: string, thumbnailID: string) => {
    const { rows } = await query<FileRow>(
      `UPDATE files SET has_thumbnail = true, thumbnail_id = $2
        WHERE id = $1 AND NOT has_thumbnail RETURNING ${FILE_COLUMNS}`,
      [fileID, thumbnailID]
    );
    return oneFile(rows);
  };

  /** Attaches a video thumbnail. Returns the file, or null if it is gone. */
  setVideoThumbnail = async (
    fileID: string,
    userID: string,
    thumbnailID: string
  ) => {
    const { rows } = await query<FileRow>(
      `UPDATE files SET has_thumbnail = true, thumbnail_id = $3, is_video = true
        WHERE id = $1 AND owner_id = $2 RETURNING ${FILE_COLUMNS}`,
      [fileID, userID, thumbnailID]
    );
    return oneFile(rows);
  };

  /**
   * Removes a one-time link, only if the file still has that link (not a
   * newer one made since).
   */
  removeOneTimePublicLink = async (fileID: unknown, token: string) => {
    const id = parseId(fileID);
    if (!id) return null;
    const { rows } = await query<FileRow>(
      `UPDATE files SET link_type = NULL, link = NULL
        WHERE id = $1 AND link = $2 AND link_type = 'one'
        RETURNING ${FILE_COLUMNS}`,
      [id, token]
    );
    return oneFile(rows);
  };

  removeLink = async (fileID: unknown, userID: string) => {
    const id = parseId(fileID);
    if (!id) return null;
    const { rows } = await query<FileRow>(
      `UPDATE files SET link_type = NULL, link = NULL
        WHERE id = $1 AND owner_id = $2 RETURNING ${FILE_COLUMNS}`,
      [id, userID]
    );
    return oneFile(rows);
  };

  /** Sets the file's link (public or one-time). */
  setLink = async (
    fileID: unknown,
    userID: string,
    linkType: "public" | "one",
    token: string
  ) => {
    const id = parseId(fileID);
    if (!id) return null;
    const { rows } = await query<FileRow>(
      `UPDATE files SET link_type = $3, link = $4
        WHERE id = $1 AND owner_id = $2 RETURNING ${FILE_COLUMNS}`,
      [id, userID, linkType, token]
    );
    return oneFile(rows);
  };

  makePublic = (fileID: unknown, userID: string, token: string) =>
    this.setLink(fileID, userID, "public", token);

  makeOneTimePublic = (fileID: unknown, userID: string, token: string) =>
    this.setLink(fileID, userID, "one", token);

  /** Moves one file to the trash as a top-level trash item. */
  trashFile = async (fileID: string, userID: string, date: Date) => {
    const { rows } = await query<FileRow>(
      `UPDATE files SET trashed = true, trashed_at = $3, trashed_with = NULL
        WHERE id = $1 AND owner_id = $2 RETURNING ${FILE_COLUMNS}`,
      [fileID, userID, date]
    );
    return oneFile(rows);
  };

  /**
   * Takes one file out of the trash into the given folder ("/" = root),
   * unless it is being deleted for good.
   */
  restoreFile = async (fileID: string, userID: string, parent: string) => {
    const { rows } = await query<FileRow>(
      `UPDATE files SET trashed = false, trashed_at = NULL, trashed_with = NULL, parent_id = $3
        WHERE id = $1 AND owner_id = $2 AND deleting IS NULL RETURNING ${FILE_COLUMNS}`,
      [fileID, userID, parent === "/" ? null : parent]
    );
    const file = await oneFile(rows);
    // 4.x wrote trashed: null on restore and its restore response showed it.
    if (file) file.metadata.trashed = null;
    return file;
  };

  /**
   * Moves every file below the folder that is not already in the trash to
   * the trash along with the folder.
   */
  trashFilesBelow = async (folderID: string, userID: string, date: Date) => {
    await query(
      `WITH RECURSIVE ${subtreeCTE("$2", "ARRAY[$1]")}
       UPDATE files SET trashed = true, trashed_at = $3, trashed_with = $1
        WHERE owner_id = $2 AND parent_id IN (SELECT id FROM subtree) AND NOT trashed`,
      [folderID, userID, date]
    );
  };

  /**
   * Takes out of the trash the files below folderID that went there along
   * with it (see FolderDB.restoreFoldersTrashedWith for the legacy case).
   */
  restoreFilesTrashedWith = async (
    folderID: string,
    userID: string,
    legacy: boolean,
    operationID: string = folderID
  ) => {
    await query(
      `WITH RECURSIVE ${subtreeCTE("$2", "ARRAY[$1]")}
       UPDATE files SET trashed = false, trashed_at = NULL, trashed_with = NULL
        WHERE owner_id = $2 AND parent_id IN (SELECT id FROM subtree)
          AND trashed AND deleting IS NULL
          AND ${legacy ? "trashed_at IS NULL" : "trashed_with = $3"}`,
      legacy ? [folderID, userID] : [folderID, userID, operationID]
    );
  };

  renameFile = async (fileID: unknown, userID: string, title: string) => {
    const id = parseId(fileID);
    if (!id) return null;
    if (!validFileName(title)) {
      throw new Error(
        "Filename is required and length must be greater than 0 and 256 characters max"
      );
    }
    const { rows } = await query<FileRow>(
      `UPDATE files SET filename = $3 WHERE id = $1 AND owner_id = $2
       RETURNING ${FILE_COLUMNS}`,
      [id, userID, title]
    );
    return oneFile(rows);
  };

  /** Puts the file into a folder ("/" = root). */
  moveFile = async (fileID: unknown, userID: string, parent: string) => {
    const id = parseId(fileID);
    if (!id) return null;
    const { rows } = await query<FileRow>(
      `UPDATE files SET parent_id = $3 WHERE id = $1 AND owner_id = $2
       RETURNING ${FILE_COLUMNS}`,
      [id, userID, parent === "/" ? null : parent]
    );
    return oneFile(rows);
  };

  /** Claims files for deletion (see StorageService). */
  claimForDeletion = async (userID: string, fileIDs: string[], claimID: string) => {
    if (!fileIDs.length) return;
    await query(
      "UPDATE files SET deleting = $3 WHERE owner_id = $1 AND id = ANY($2::text[])",
      [userID, fileIDs, claimID]
    );
  };

  /** Gives up claims of claimID (on the given files, or on all of them). */
  releaseClaims = async (userID: string, claimID: string, fileIDs?: string[]) => {
    await query(
      `UPDATE files SET deleting = NULL WHERE owner_id = $1 AND deleting = $2
        ${fileIDs ? "AND id = ANY($3::text[])" : ""}`,
      fileIDs ? [userID, claimID, fileIDs] : [userID, claimID]
    );
  };

  // DELETE

  /** Removes the row of a file claimed with claimID (if still claimed). */
  deleteClaimedFile = async (fileID: string, userID: string, claimID: string) => {
    const result = await query(
      "DELETE FROM files WHERE id = $1 AND owner_id = $2 AND deleting = $3",
      [fileID, userID, claimID]
    );
    return result.rowCount ?? 0;
  };
}

export default FileDB;
