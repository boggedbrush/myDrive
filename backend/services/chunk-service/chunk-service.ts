import { Response, Request } from "express";
import { UserInterface } from "../../models/user-model";
import NotFoundError from "../../utils/NotFoundError";
import crypto from "crypto";
import uploadFileToStorage from "./utils/getBusboyData";
import videoChecker from "../../utils/videoChecker";
import imageChecker from "../../utils/imageChecker";
import File, { FileInterface } from "../../models/file-model";
import FileDB from "../../db/mongoDB/fileDB";
import FolderDB from "../../db/mongoDB/folderDB";
import env from "../../enviroment/env";
import { FolderInterface } from "../../models/folder-model";
import ForbiddenError from "../../utils/ForbiddenError";
import BadRequestError from "../../utils/BadRequestError";
import InternalServerError from "../../utils/InternalServerError";
import { createGenericParams } from "./utils/storageHelper";
import ThumbnailDB from "../../db/mongoDB/thumbnailDB";
import UserDB from "../../db/mongoDB/userDB";
import archiver from "archiver";
import getFolderBusboyData from "./utils/getFolderUploadBusboyData";
import { getStorageActions } from "./actions/helper-actions";
import getThumbnailData from "./utils/getThumbnailData";
import getFileData, {
  createPlaintextRangeStreams,
  sendStream,
} from "./utils/getFileData";
import getPublicFileData from "./utils/getPublicFileData";
import createVideoThumbnail from "./utils/createVideoThumbnail";
import createThumbnail from "./utils/createImageThumbnail";
import { removeStoredBlob, StoredUpload } from "./utils/storeUpload";
import { ObjectId } from "mongodb";
import {
  filesOf,
  MultiItem,
  sortFoldersDeepFirst,
} from "../file-service/file-service";
import FolderService from "../folder-service/folder-service";

const fileDB = new FileDB();
const folderDB = new FolderDB();
const thumbnailDB = new ThumbnailDB();
const userDB = new UserDB();

const storageActions = getStorageActions();
const folderService = new FolderService();

/** Thumbnails are made for images below this size (bytes). */
const IMAGE_THUMBNAIL_LIMIT = 15728640;

/** Attaches a thumbnail when the file is an image (or a video, if enabled). */
const createThumbnailFor = async (file: FileInterface, user: UserInterface) => {
  if (file.metadata.isVideo) {
    if (!env.videoThumbnailsEnabled) return file;
    return createVideoThumbnail(file, file.filename, user);
  }
  if (file.length < IMAGE_THUMBNAIL_LIMIT && imageChecker(file.filename)) {
    return createThumbnail(file, file.filename, user);
  }
  return file;
};

/** A trashed item that was trashed itself (a top-level item of the trash). */
const isSeparateTrashItem = (item: {
  trashed?: boolean | null;
  trashedAt?: Date;
  trashedWith?: string;
}) => !!item.trashed && !!item.trashedAt && !item.trashedWith;

/** Errors collected while deleting several things. */
type DeleteFailure = { id: string; error: unknown };

const deleteFailureError = (failures: DeleteFailure[], total: number) => {
  console.log("Delete failures", failures);
  if (failures.every((f) => f.error instanceof NotFoundError)) {
    return new NotFoundError(
      failures.length === total
        ? "Items Not Found"
        : `${failures.length} of ${total} items were not found`
    );
  }
  return new InternalServerError(
    `${failures.length} of ${total} items could not be deleted`
  );
};

/** Inserts the document of a stored upload, or removes the blob on error. */
const insertUploadedFile = async (
  user: UserInterface,
  stored: StoredUpload,
  filename: string,
  parent: string,
  parentList: string
) => {
  try {
    const file = new File({
      filename,
      uploadDate: new Date().toISOString(),
      length: stored.length,
      metadata: {
        ...stored.metadata,
        owner: user._id.toString(),
        parent,
        parentList,
        hasThumbnail: false,
        thumbnailID: "",
        isVideo: videoChecker(filename),
        size: stored.size,
      },
    });
    await file.save();
    return file;
  } catch (e) {
    await removeStoredBlob(stored.metadata);
    throw e;
  }
};

/**
 * Parses a Range header against a file of `size` bytes (RFC 9110, a
 * single range). Returns null when there is no Range header, "invalid" when
 * it cannot be satisfied, else the inclusive byte range.
 */
const parseRange = (header: string | undefined, size: number) => {
  if (header === undefined) return null;
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!match || (match[1] === "" && match[2] === "")) return "invalid";
  let start: number;
  let end: number;
  if (match[1] === "") {
    // Suffix range: the last N bytes.
    const length = Number(match[2]);
    if (length === 0) return "invalid";
    start = Math.max(0, size - length);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
    if (match[2] !== "" && Number(match[2]) < start) return "invalid";
  }
  if (start >= size || end < start) return "invalid";
  return { start, end };
};

class StorageService {
  constructor() {}

  /**
   * Stores one uploaded file. The response is the final document (with its
   * thumbnail when one was made). A missing or trashed parent folder, or a
   * request without exactly one file, is refused and nothing is kept.
   */
  uploadFile = async (user: UserInterface, busboy: any, req: Request) => {
    const userID = user._id.toString();
    const { stored, filename, parent } = await uploadFileToStorage(
      busboy,
      user,
      req
    );

    let parentList: string[];
    try {
      ({ parentList } = await folderService.getMoveTarget(userID, parent));
    } catch (e) {
      await removeStoredBlob(stored.metadata);
      if (e instanceof NotFoundError) {
        throw new NotFoundError("Parent Folder Not Found");
      }
      if (e instanceof BadRequestError) {
        throw new BadRequestError("Cannot upload into a folder in the trash");
      }
      throw e;
    }

    const file = await insertUploadedFile(
      user,
      stored,
      filename,
      parent,
      parentList.join(",")
    );

    const withThumbnail = await createThumbnailFor(file, user);

    const finalFile = await fileDB.getFileInfo(file._id.toString(), userID);

    return finalFile || withThumbnail;
  };

  /**
   * Stores an uploaded folder tree. Either everything is created (folders,
   * files, thumbnails) or, on any failure, everything the request created
   * is removed again.
   */
  uploadFolder = async (user: UserInterface, busboy: any, req: Request) => {
    const userID = user._id.toString();
    const { entries, parent } = await getFolderBusboyData(busboy, user, req);

    const createdFolderIDs: string[] = [];
    const insertedFiles: FileInterface[] = [];

    try {
      const { parentList } = await folderService.getMoveTarget(userID, parent);

      const segmentsOf = (path: string) =>
        path.split("/").filter((segment) => segment !== "");

      for (const entry of entries) {
        const segments = segmentsOf(entry.path);
        if (
          segments.length < 2 ||
          segments.some((segment) => segment.length >= 256)
        ) {
          throw new BadRequestError("Invalid file path in folder upload");
        }
      }

      const rootFolder = await folderDB.createFolder({
        name: segmentsOf(entries[0].path)[0],
        parent: parentList[parentList.length - 1],
        owner: userID,
        parentList: parentList,
      });
      createdFolderIDs.push(rootFolder._id.toString());

      const rootParentList = [...parentList, rootFolder._id.toString()];

      // Sub-folders by their path below the root folder ("sub/deeper").
      const folders = new Map<string, FolderInterface>();
      const folderFor = async (path: string[]): Promise<FolderInterface> => {
        if (!path.length) return rootFolder;
        const key = path.join("/");
        const existing = folders.get(key);
        if (existing) return existing;
        const parentFolder = await folderFor(path.slice(0, -1));
        const folder = await folderDB.createFolder({
          name: path[path.length - 1],
          parent: parentFolder._id.toString(),
          owner: userID,
          parentList: [
            ...parentFolder.parentList.map(String),
            parentFolder._id.toString(),
          ],
        });
        createdFolderIDs.push(folder._id.toString());
        folders.set(key, folder);
        return folder;
      };

      for (const entry of entries) {
        const segments = segmentsOf(entry.path);
        const folder = await folderFor(segments.slice(1, -1));
        const folderID = folder._id.toString();
        const folderParentList =
          folder === rootFolder
            ? rootParentList
            : [...folder.parentList.map(String), folderID];
        const file = await insertUploadedFile(
          user,
          entry.stored,
          segments[segments.length - 1],
          folderID,
          folderParentList.join(",")
        );
        insertedFiles.push(file);
      }

      for (const file of insertedFiles) {
        await createThumbnailFor(file, user);
      }
    } catch (e) {
      const insertedIDs = new Set(insertedFiles.map((f) => f._id.toString()));
      for (const file of insertedFiles) {
        const current = await fileDB.getFileInfo(file._id.toString(), userID);
        await this.deleteFileDocument(userID, current || file).catch(
          (error) => console.log("Folder upload cleanup failed", error)
        );
      }
      for (const entry of entries) {
        const stored = entry.stored.metadata;
        const inserted = insertedFiles.some(
          (f) =>
            insertedIDs.has(f._id.toString()) &&
            (f.metadata.filePath || f.metadata.s3ID) ===
              (stored.filePath || stored.s3ID)
        );
        if (!inserted) await removeStoredBlob(stored);
      }
      await folderDB.deleteFoldersByIDs(createdFolderIDs, userID);
      throw e;
    }
  };

  downloadFile = async (user: UserInterface, fileID: string, res: Response) => {
    await getFileData(res, fileID, user);
  };

  /**
   * Streams a ZIP of the given folders (with everything below them that is
   * not in the trash) and files. Every item and every stored blob is checked
   * before the response starts, so a request that cannot be served gets an
   * error status; a failure while streaming aborts the response instead of
   * ending it as if the archive were complete.
   */
  downloadZip = async (
    userID: string,
    folderIDs: string[],
    fileIDs: string[],
    res: Response
  ) => {
    folderIDs = (Array.isArray(folderIDs) ? folderIDs : []).map(String);
    fileIDs = (Array.isArray(fileIDs) ? fileIDs : []).map(String);

    if (!folderIDs.length && !fileIDs.length) {
      throw new BadRequestError("No items to download");
    }

    const user = await userDB.getUserInfo(userID);

    if (!user) throw new NotFoundError("User Not Found");

    const password = user.getEncryptionKey();

    if (!password) throw new ForbiddenError("Invalid Encryption Key");

    const folderNames = new Map<string, string | null>();
    const folderName = async (folderID: string) => {
      if (!folderNames.has(folderID)) {
        const folder = ObjectId.isValid(folderID)
          ? await folderDB.getFolderInfo(folderID, userID)
          : null;
        folderNames.set(folderID, folder ? folder.name : null);
      }
      return folderNames.get(folderID)!;
    };

    const formatName = (name: string) => {
      return name.replace(/[/\\?%*:|"<>]/g, "-").trim();
    };

    const usedNames = new Set<string>();
    const uniqueName = (name: string) => {
      if (!usedNames.has(name)) {
        usedNames.add(name);
        return name;
      }
      const slash = name.lastIndexOf("/");
      const directory = name.slice(0, slash + 1);
      const base = name.slice(slash + 1);
      const dot = base.lastIndexOf(".");
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const extension = dot > 0 ? base.slice(dot) : "";
      for (let counter = 1; ; counter++) {
        const candidate = `${directory}${stem}-${counter}${extension}`;
        if (!usedNames.has(candidate)) {
          usedNames.add(candidate);
          return candidate;
        }
      }
    };

    const entries: { file: FileInterface; name: string }[] = [];

    for (const folderID of folderIDs) {
      const folder = await folderDB.getFolderInfo(folderID, userID);

      if (!folder) throw new NotFoundError("Folder Info Not Found Error");

      const files = await fileDB.getDescendantFiles(userID, [folderID]);

      for (const file of files) {
        if (file.metadata.processingFile) continue;
        if (file.metadata.trashed && !folder.trashed) continue;

        // Paths start at the drive root, as the folders appear in the drive.
        let directory = "";
        for (const parent of file.metadata.parentList.split(",")) {
          if (parent === "/") continue;
          const name = await folderName(parent);
          if (name !== null) directory += formatName(name) + "/";
        }

        entries.push({
          file,
          name: uniqueName(directory + formatName(file.filename)),
        });
      }
    }

    for (const fileID of fileIDs) {
      const file = await fileDB.getFileInfo(fileID, userID);

      if (!file) throw new NotFoundError("File Info Not Found Error");

      entries.push({ file, name: uniqueName(formatName(file.filename)) });
    }

    for (const { file } of entries) {
      const params = createGenericParams({
        filePath: file.metadata.filePath,
        Key: file.metadata.s3ID,
      });
      if (!(await storageActions.exists(params))) {
        throw new InternalServerError(
          `The stored data of "${file.filename}" is missing`
        );
      }
    }

    const archive = archiver("zip", {
      zlib: { level: 9 },
    });

    let failed: Error | null = null;
    let closed = false;

    const abort = (e: Error) => {
      if (failed) return;
      failed = e;
      console.log("ZIP download failed", e);
      archive.abort();
      res.destroy(e);
    };

    archive.on("error", abort);
    res.on("close", () => {
      closed = true;
      if (!res.writableFinished) archive.abort();
    });

    res.set("Content-Type", "application/zip");
    res.set(
      "Content-Disposition",
      `attachment; filename="myDrive-${new Date().toISOString()}.zip"`
    );

    archive.pipe(res);

    const appendEntry = (file: FileInterface, name: string) =>
      new Promise<void>((resolve, reject) => {
        const readStream = storageActions.createReadStream(
          createGenericParams({
            filePath: file.metadata.filePath,
            Key: file.metadata.s3ID,
          })
        );
        const CIPHER_KEY = crypto
          .createHash("sha256")
          .update(password)
          .digest();
        const decipher = crypto.createDecipheriv(
          "aes256",
          CIPHER_KEY,
          file.metadata.IV
        );

        const onEntry = () => {
          archive.off("entry", onEntry);
          resolve();
        };
        const onError = (e: Error) => {
          archive.off("entry", onEntry);
          (readStream as unknown as { destroy?: () => void }).destroy?.();
          reject(e);
        };

        readStream.on("error", onError);
        decipher.on("error", onError);
        archive.on("entry", onEntry);
        archive.append(readStream.pipe(decipher), { name });
      });

    try {
      for (const { file, name } of entries) {
        if (failed || closed) return;
        await appendEntry(file, name);
      }
      if (failed || closed) return;
      await archive.finalize();
    } catch (e) {
      abort(e as Error);
    }
  };

  getThumbnail = async (user: UserInterface, id: string, res: Response) => {
    await getThumbnailData(res, id, user);
  };

  getFullThumbnail = async (
    user: UserInterface,
    fileID: string,
    res: Response
  ) => {
    await getFileData(res, fileID, user);
  };

  /**
   * Serves a video with HTTP range semantics: 200 with the whole file when
   * there is no Range header, 206 with exactly the requested bytes, 416
   * (with Content-Range: bytes * /size) for a range that cannot be served.
   */
  streamVideo = async (
    user: UserInterface,
    fileID: string,
    headers: any,
    res: Response
  ) => {
    const userID = user._id;
    const currentFile = await fileDB.getFileInfo(fileID, userID.toString());

    if (!currentFile) throw new NotFoundError("Video File Not Found");

    const password = user.getEncryptionKey();

    if (!password) throw new ForbiddenError("Invalid Encryption Key");

    const fileSize = currentFile.metadata.size;
    const range = parseRange(headers.range, fileSize);

    res.set("Accept-Ranges", "bytes");
    res.set("Content-Type", "video/mp4");

    if (range === "invalid") {
      res.status(416).set("Content-Range", `bytes */${fileSize}`).end();
      return;
    }

    if (fileSize === 0) {
      res.status(200).set("Content-Length", "0").end();
      return;
    }

    const { start, end } = range || { start: 0, end: fileSize - 1 };

    const streams = await createPlaintextRangeStreams(
      currentFile,
      password,
      start,
      end
    );

    if (range) {
      res.status(206);
      res.set("Content-Range", `bytes ${start}-${end}/${fileSize}`);
    } else {
      res.status(200);
    }
    res.set("Content-Length", String(end - start + 1));

    await sendStream(res, streams);
  };

  getPublicDownload = async (fileID: string, tempToken: any, res: Response) => {
    await getPublicFileData(res, fileID, tempToken);
  };

  /**
   * Permanently deletes a file document with its stored blob and its
   * thumbnail. Pieces that are already gone (thumbnail document, blobs) are
   * skipped; the row goes only once its blobs are gone, so an error leaves
   * the file in place to be deleted again.
   */
  deleteFileDocument = async (userID: string, file: FileInterface) => {
    const thumbnailID = file.metadata.thumbnailID;

    if (thumbnailID && ObjectId.isValid(thumbnailID)) {
      const thumbnail = await thumbnailDB.getThumbnailInfo(userID, thumbnailID);

      if (thumbnail) {
        await storageActions.removeChunks(
          createGenericParams({ filePath: thumbnail.path, Key: thumbnail.s3ID })
        );
        await thumbnailDB.removeThumbnail(userID, thumbnail._id);
      }
    }

    await storageActions.removeChunks(
      createGenericParams({
        filePath: file.metadata.filePath,
        Key: file.metadata.s3ID,
      })
    );
    await fileDB.deleteFile(file._id.toString(), userID);
  };

  /**
   * Deletes the files, then the folders, except the folders still holding a
   * file that could not be deleted (so it stays reachable and can be
   * deleted again). Returns the failures.
   */
  deleteFilesAndFolders = async (
    userID: string,
    files: FileInterface[],
    folderIDs: string[]
  ) => {
    const failures: DeleteFailure[] = [];
    const keepFolders = new Set<string>();

    for (const file of files) {
      try {
        await this.deleteFileDocument(userID, file);
      } catch (error) {
        failures.push({ id: file._id.toString(), error });
        for (const id of file.metadata.parentList.split(",")) {
          keepFolders.add(id);
        }
      }
    }

    await folderDB.deleteFoldersByIDs(
      folderIDs.filter((id) => !keepFolders.has(id)),
      userID
    );

    return failures;
  };

  deleteMulti = async (userID: string, items: MultiItem[]) => {
    const failures: DeleteFailure[] = [];
    let notFound = 0;

    const attempt = async (id: string, remove: () => Promise<void>) => {
      try {
        await remove();
      } catch (error) {
        // Already gone (for example below a folder deleted earlier in the
        // same request): nothing left to delete.
        if (error instanceof NotFoundError) notFound++;
        else failures.push({ id, error });
      }
    };

    for (const file of filesOf(items)) {
      await attempt(file.id, () => this.deleteFile(userID, file.id));
    }
    for (const folder of sortFoldersDeepFirst(items)) {
      await attempt(folder.id, () => this.deleteFolder(userID, folder.id));
    }

    if (failures.length) throw deleteFailureError(failures, items.length);
    if (items.length && notFound === items.length) {
      throw new NotFoundError("Items Not Found");
    }
  };

  deleteFile = async (userID: string, fileID: string) => {
    const file = await fileDB.getFileInfo(fileID, userID);

    if (!file) throw new NotFoundError("Delete File Not Found Error");

    await this.deleteFileDocument(userID, file);
  };

  /**
   * Permanently deletes a folder and everything below it (folder rows,
   * file rows, blobs, thumbnails), whatever their trash state, except items
   * below it that were moved to the trash separately: those stay in the
   * trash, and restoring them later puts them at the root.
   */
  deleteFolder = async (userID: string, folderID: string) => {
    const folder = await folderDB.getFolderInfo(folderID, userID);

    if (!folder) throw new NotFoundError("Delete Folder Not Found Error");

    const descendants = await folderDB.getDescendantFolders(userID, folderID);
    const files = await fileDB.getDescendantFiles(userID, [folderID]);

    const kept = new Set(
      descendants.filter(isSeparateTrashItem).map((f) => f._id.toString())
    );
    const underKept = (parentList: string[]) =>
      parentList.some((id) => kept.has(String(id)));

    const folderIDs = [
      folderID,
      ...descendants
        .filter(
          (f) =>
            !kept.has(f._id.toString()) &&
            !underKept(f.parentList.map(String))
        )
        .map((f) => f._id.toString()),
    ];
    const filesToDelete = files.filter(
      (f) =>
        !isSeparateTrashItem(f.metadata) &&
        !underKept(f.metadata.parentList.split(","))
    );

    const failures = await this.deleteFilesAndFolders(
      userID,
      filesToDelete,
      folderIDs
    );

    if (failures.length) {
      console.log("Delete folder failures", failures);
      throw new InternalServerError(
        `${failures.length} of ${filesToDelete.length} files in the folder could not be deleted`
      );
    }
  };

  /**
   * Permanently deletes everything of the user that is in the trash:
   * trashed files, trashed folders and everything below them.
   */
  emptyTrash = async (userID: string) => {
    const trashedFolders = await folderDB.getTrashedFolders(userID);
    const trashedFolderIDs = new Set(
      trashedFolders.map((f) => f._id.toString())
    );

    // Trashed folders with no trashed folder above them: their subtrees
    // hold every other trashed folder.
    const roots = trashedFolders
      .filter((f) => !f.parentList.some((id) => trashedFolderIDs.has(String(id))))
      .map((f) => f._id.toString());

    const folderIDs = new Set(trashedFolderIDs);
    const filesByID = new Map<string, FileInterface>();

    for (const file of await fileDB.getTrashedFiles(userID)) {
      filesByID.set(file._id.toString(), file);
    }

    const CHUNK = 200;
    for (let i = 0; i < roots.length; i += CHUNK) {
      const chunk = roots.slice(i, i + CHUNK);
      for (const folder of await folderDB.getDescendantFoldersOfMany(
        userID,
        chunk
      )) {
        folderIDs.add(folder._id.toString());
      }
      for (const file of await fileDB.getDescendantFiles(userID, chunk)) {
        filesByID.set(file._id.toString(), file);
      }
    }

    const files = [...filesByID.values()];
    const failures = await this.deleteFilesAndFolders(userID, files, [
      ...folderIDs,
    ]);

    if (failures.length) {
      console.log("Empty trash failures", failures);
      throw new InternalServerError(
        `${failures.length} of ${files.length} files in the trash could not be deleted`
      );
    }

    return { files: files.length, folders: folderIDs.size };
  };
}

export default StorageService;
