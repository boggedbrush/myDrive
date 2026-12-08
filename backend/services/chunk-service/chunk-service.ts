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
  foldersDeepFirst,
  MultiItem,
} from "../file-service/file-service";
import FolderService from "../folder-service/folder-service";
import ConflictError from "../../utils/ConflictError";
import withUserLock from "../../utils/userLock";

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

    // The bytes are stored by now; checking the target folder and adding
    // the file to it happen under the user's lock, so the folder cannot go
    // to the trash (or away) in between.
    const file = await withUserLock(userID, async () => {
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

      return insertUploadedFile(
        user,
        stored,
        filename,
        parent,
        parentList.join(",")
      );
    });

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

    // Creating the folders and files (and undoing that on failure) happens
    // under the user's lock, so the target folder cannot go to the trash
    // (or away) in between; thumbnails are made afterwards.
    await withUserLock(userID, async () => {
      try {
        const { parentList } = await folderService.getMoveTarget(
          userID,
          parent
        );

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
      } catch (e) {
        const insertedIDs = new Set(
          insertedFiles.map((f) => f._id.toString())
        );
        for (const file of insertedFiles) {
          const current = await fileDB.getFileInfo(file._id.toString(), userID);
          await this.removeFileBlobsAndRow(userID, current || file).catch(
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
    });

    for (const file of insertedFiles) {
      await createThumbnailFor(file, user);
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
    // The entry being read: destroyed when the download stops early, which
    // closes the stored file or the S3 request (archive.abort() alone
    // leaves them open).
    let active: NodeJS.ReadableStream[] = [];
    // Settles the wait for the entry being read, which never finishes once
    // the archive is aborted.
    let stopEntry: (() => void) | null = null;
    const destroyActive = () => {
      for (const stream of active) {
        (stream as unknown as { destroy?: () => void }).destroy?.();
      }
      active = [];
      stopEntry?.();
    };

    const abort = (e: Error) => {
      if (failed) return;
      failed = e;
      console.log("ZIP download failed", e);
      archive.abort();
      destroyActive();
      res.destroy(e);
    };

    archive.on("error", abort);
    res.on("close", () => {
      closed = true;
      if (!res.writableFinished) {
        archive.abort();
        destroyActive();
      }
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
          active = [];
          stopEntry = null;
          resolve();
        };
        stopEntry = () => {
          archive.off("entry", onEntry);
          stopEntry = null;
          resolve();
        };
        const onError = (e: Error) => {
          archive.off("entry", onEntry);
          (readStream as unknown as { destroy?: () => void }).destroy?.();
          decipher.destroy();
          reject(e);
        };

        readStream.on("error", onError);
        decipher.on("error", onError);
        archive.on("entry", onEntry);
        active = [readStream, decipher];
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

  /*
   * Permanent deletion.
   *
   * Every permanent delete (empty trash, delete of a file or folder,
   * remove-multi) works in three steps:
   *
   * 1. Under the user's lock, decide what goes and CLAIM it: a conditional
   *    update marks each row with a claim id, but only if the row is still
   *    in the trash state it was decided on (in the trash, or not, for a
   *    delete of an item that is not in the trash). A restore that came
   *    first wins and its item is not claimed; a claimed item can no
   *    longer be restored (restore answers 409), also from another server
   *    process, because the restore updates require no claim.
   * 2. Without the lock (this can take long on S3), for each claimed file:
   *    remove its thumbnail and blob, then its row, and the row only while
   *    it still carries this claim. "Row removed only after its blobs are
   *    gone" holds, so a failure never leaves a row without data; a file
   *    that fails keeps its row and loses the claim (it stays in the trash
   *    and can be deleted again).
   * 3. Under the lock, remove the claimed folders, except those that still
   *    hold something that stays (a file that failed, an item not in the
   *    trash, ...): those stay with their ancestors so that what they hold
   *    stays reachable. Items trashed separately are listed at the top of
   *    the trash on their own and keep nothing.
   *
   * A server that stops between the steps leaves claims behind: those
   * items stay in the trash, cannot be restored, and are deleted by the
   * next empty trash or delete. The lock covers one server process; with
   * several, an item added to a claimed folder by another process after
   * step 3 checked that folder (a few milliseconds) would lose its folder.
   */

  /**
   * Removes a file's thumbnail (blob and document) and its blob. Pieces
   * that are already gone are skipped.
   */
  private removeFileBlobs = async (userID: string, file: FileInterface) => {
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
  };

  /**
   * Deletes a file nobody else can reach yet (cleanup of a failed folder
   * upload): blobs first, then the row.
   */
  private removeFileBlobsAndRow = async (userID: string, file: FileInterface) => {
    await this.removeFileBlobs(userID, file);
    await fileDB.deleteFile(file._id.toString(), userID);
  };

  /**
   * Claims files (step 1), each on the trash state it was read in. Returns
   * the ids of every file claimed with claimID so far.
   */
  private claimFiles = async (
    userID: string,
    files: FileInterface[],
    claimID: string
  ) => {
    const ids = (trashed: boolean) =>
      files
        .filter((f) => !!f.metadata.trashed === trashed)
        .map((f) => f._id.toString());
    await fileDB.claimForDeletion(userID, ids(true), claimID, true);
    await fileDB.claimForDeletion(userID, ids(false), claimID, false);
    return new Set(await fileDB.getClaimedIDs(userID, claimID));
  };

  /** Claims folders (step 1), like claimFiles. */
  private claimFolders = async (
    userID: string,
    folders: FolderInterface[],
    claimID: string
  ) => {
    const ids = (trashed: boolean) =>
      folders.filter((f) => !!f.trashed === trashed).map((f) => f._id.toString());
    await folderDB.claimForDeletion(userID, ids(true), claimID, true);
    await folderDB.claimForDeletion(userID, ids(false), claimID, false);
    return new Set(await folderDB.getClaimedIDs(userID, claimID));
  };

  /**
   * Step 1 for a folder and what is below it: everything below, except
   * items trashed separately (they stay in the trash, and restoring them
   * later puts them at the root) and what is below those.
   *
   * When the folder is in the trash, items below it that are not in the
   * trash are not deleted either: they can only be there because they
   * were added or restored into it while it was being trashed or deleted,
   * and they keep the folder (see step 3). Exception: below a folder
   * trashed by myDrive 4.0.x, which did not mark the files below a trashed
   * sub-folder, everything goes, as it always did.
   */
  private claimFolderTree = async (
    userID: string,
    folder: FolderInterface,
    claimID: string
  ) => {
    const folderID = folder._id.toString();
    const descendants = await folderDB.getDescendantFolders(userID, folderID);
    const files = await fileDB.getDescendantFiles(userID, [folderID]);

    const kept = new Set(
      descendants.filter(isSeparateTrashItem).map((f) => f._id.toString())
    );
    const underKept = (parentList: string[]) =>
      parentList.some((id) => kept.has(String(id)));

    const isLegacyTrashed = (f: FolderInterface) => !!f.trashed && !f.trashedAt;
    const legacy = new Set(
      [folder, ...descendants]
        .filter(isLegacyTrashed)
        .map((f) => f._id.toString())
    );
    const goesWithFolder = (trashed: boolean, ancestors: string[]) =>
      !folder.trashed ||
      trashed ||
      ancestors.some((id) => legacy.has(String(id)));

    const folders = descendants.filter((f) => {
      const ancestors = f.parentList.map(String);
      return (
        !kept.has(f._id.toString()) &&
        !underKept(ancestors) &&
        goesWithFolder(!!f.trashed, [...ancestors, f._id.toString()])
      );
    });
    const filesToDelete = files.filter((f) => {
      const ancestors = f.metadata.parentList.split(",");
      return (
        !isSeparateTrashItem(f.metadata) &&
        !underKept(ancestors) &&
        goesWithFolder(!!f.metadata.trashed, ancestors)
      );
    });

    // The folder itself first: if it changed state since it was read (in
    // another server process), nothing below it is claimed either.
    const claimedRoot = await this.claimFolders(userID, [folder], claimID);
    if (!claimedRoot.has(folderID)) {
      throw new ConflictError("The folder was changed while being deleted");
    }
    await this.claimFolders(userID, folders, claimID);
    const claimedFiles = await this.claimFiles(userID, filesToDelete, claimID);
    return claimedFiles.size;
  };

  /** Step 2: deletes the claimed files. Returns the failures. */
  private deleteClaimedFiles = async (userID: string, claimID: string) => {
    const failures: DeleteFailure[] = [];
    for (const file of await fileDB.getClaimed(userID, claimID)) {
      const fileID = file._id.toString();
      try {
        await this.removeFileBlobs(userID, file);
        await fileDB.deleteClaimedFile(fileID, userID, claimID);
      } catch (error) {
        failures.push({ id: fileID, error });
        await fileDB
          .releaseClaims(userID, claimID, [fileID])
          .catch((e) => console.log("Could not release a delete claim", e));
      }
    }
    return failures;
  };

  /** Step 3: deletes the claimed folders that hold nothing that stays. */
  private deleteClaimedFolders = async (userID: string, claimID: string) => {
    const claimed = await folderDB.getClaimedIDs(userID, claimID);
    const claimedIDs = new Set(claimed);
    const keep = new Set<string>();

    // A survivor keeps the claimed folders on its path up to the first
    // folder that is not being deleted (which stays anyway).
    const keepPathOf = (ancestors: string[]) => {
      for (const id of [...ancestors].map(String).reverse()) {
        if (!claimedIDs.has(id)) break;
        keep.add(id);
      }
    };

    const CHUNK = 200;
    for (let i = 0; i < claimed.length; i += CHUNK) {
      const chunk = claimed.slice(i, i + CHUNK);
      for (const file of await fileDB.getDescendantFiles(userID, chunk)) {
        if (!isSeparateTrashItem(file.metadata)) {
          keepPathOf(file.metadata.parentList.split(","));
        }
      }
      for (const folder of await folderDB.getDescendantFoldersOfMany(
        userID,
        chunk
      )) {
        if (claimedIDs.has(folder._id.toString())) continue;
        if (!isSeparateTrashItem(folder)) keepPathOf(folder.parentList);
      }
    }

    await folderDB.deleteClaimed(
      userID,
      claimID,
      claimed.filter((id) => !keep.has(id))
    );
    await folderDB.releaseClaims(userID, claimID);
    return claimed.length - keep.size;
  };

  /**
   * Steps 2 and 3 for a claim made by `claim` under the lock. Claims left
   * over by an unexpected error are released.
   */
  private deleteWithClaim = async <T>(
    userID: string,
    claim: (claimID: string) => Promise<T>
  ) => {
    const claimID = crypto.randomUUID();
    try {
      const claimed = await withUserLock(userID, () => claim(claimID));
      const failures = await this.deleteClaimedFiles(userID, claimID);
      const deletedFolders = await withUserLock(userID, () =>
        this.deleteClaimedFolders(userID, claimID)
      );
      return { claimed, failures, deletedFolders };
    } catch (e) {
      await fileDB.releaseClaims(userID, claimID).catch(() => {});
      await folderDB.releaseClaims(userID, claimID).catch(() => {});
      throw e;
    }
  };

  deleteMulti = async (userID: string, items: MultiItem[]) => {
    let notFound = 0;

    const { failures } = await this.deleteWithClaim(userID, async (claimID) => {
      const files: FileInterface[] = [];
      for (const item of filesOf(items)) {
        const file = await fileDB.getFileInfo(item.id, userID);
        // Already gone: nothing left to delete.
        if (file) files.push(file);
        else notFound++;
      }
      const claimed = await this.claimFiles(userID, files, claimID);
      if (files.some((file) => !claimed.has(file._id.toString()))) {
        throw new ConflictError("An item was changed while being deleted");
      }
      for (const item of await foldersDeepFirst(userID, items)) {
        const folder = await folderDB.getFolderInfo(item.id, userID);
        if (!folder) {
          notFound++;
          continue;
        }
        // Already claimed as part of a folder selected with it.
        if (folder.deleting === claimID) continue;
        await this.claimFolderTree(userID, folder, claimID);
      }
    });

    if (failures.length) throw deleteFailureError(failures, items.length);
    if (items.length && notFound === items.length) {
      throw new NotFoundError("Items Not Found");
    }
  };

  deleteFile = async (userID: string, fileID: string) => {
    await this.deleteWithClaim(userID, async (claimID) => {
      const file = await fileDB.getFileInfo(fileID, userID);

      if (!file) throw new NotFoundError("Delete File Not Found Error");

      const claimed = await this.claimFiles(userID, [file], claimID);
      if (!claimed.has(fileID)) {
        throw new ConflictError("The file was changed while being deleted");
      }
    }).then(({ failures }) => {
      if (failures.length) throw failures[0].error;
    });
  };

  /**
   * Permanently deletes a folder and everything below it (folder rows,
   * file rows, blobs, thumbnails); see claimFolderTree for what stays.
   */
  deleteFolder = async (userID: string, folderID: string) => {
    const { claimed, failures } = await this.deleteWithClaim(
      userID,
      async (claimID) => {
        const folder = await folderDB.getFolderInfo(folderID, userID);

        if (!folder) throw new NotFoundError("Delete Folder Not Found Error");

        return this.claimFolderTree(userID, folder, claimID);
      }
    );

    if (failures.length) {
      console.log("Delete folder failures", failures);
      throw new InternalServerError(
        `${failures.length} of ${claimed} files in the folder could not be deleted`
      );
    }
  };

  /**
   * Permanently deletes everything of the user that is in the trash:
   * trashed files and trashed folders (with what is below them; see
   * claimFolderTree for what stays).
   *
   * An item trashed along with a folder (trashedWith) belongs to the trash
   * only while that folder is in the trash: if that folder is back out of
   * the trash (a restore interrupted midway), the item is not listed in the
   * trash and is not deleted either. If that folder no longer exists, the
   * item is deleted.
   */
  emptyTrash = async (userID: string) => {
    const { claimed, failures, deletedFolders } = await this.deleteWithClaim(
      userID,
      async (claimID) => {
        const trashedFolders = await folderDB.getTrashedFolders(userID);
        const trashedFiles = await fileDB.getTrashedFiles(userID);
        const trashedFolderIDs = new Set(
          trashedFolders.map((f) => f._id.toString())
        );

        const withIDs = [
          ...trashedFolders.map((f) => f.trashedWith),
          ...trashedFiles.map((f) => f.metadata.trashedWith),
        ].filter((id): id is string => !!id && !trashedFolderIDs.has(id));
        const existingWith = new Set(
          (await folderDB.getFoldersByIDs(userID, [...new Set(withIDs)])).map(
            (f) => f._id.toString()
          )
        );
        const inTrash = (trashedWith?: string) =>
          !trashedWith ||
          trashedFolderIDs.has(String(trashedWith)) ||
          !existingWith.has(String(trashedWith));

        const folders = trashedFolders.filter((f) => inTrash(f.trashedWith));
        const files = trashedFiles.filter((f) => inTrash(f.metadata.trashedWith));

        // Below folders trashed by myDrive 4.0.x, also what is not marked as
        // trashed (see claimFolderTree).
        const legacyRoots = folders
          .filter((f) => !f.trashedAt)
          .map((f) => f._id.toString());
        const CHUNK = 200;
        for (let i = 0; i < legacyRoots.length; i += CHUNK) {
          const chunk = legacyRoots.slice(i, i + CHUNK);
          for (const folder of await folderDB.getDescendantFoldersOfMany(
            userID,
            chunk
          )) {
            if (!folder.trashed) folders.push(folder);
          }
          for (const file of await fileDB.getDescendantFiles(userID, chunk)) {
            if (!file.metadata.trashed) files.push(file);
          }
        }

        await this.claimFolders(userID, folders, claimID);
        return (await this.claimFiles(userID, files, claimID)).size;
      }
    );

    if (failures.length) {
      console.log("Empty trash failures", failures);
      throw new InternalServerError(
        `${failures.length} of ${claimed} files in the trash could not be deleted`
      );
    }

    return { files: claimed, folders: deletedFolders };
  };
}

export default StorageService;
