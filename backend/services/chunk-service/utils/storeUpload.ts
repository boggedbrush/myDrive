import { Readable, Transform } from "stream";
import crypto from "crypto";
import uuid from "uuid";
import { UserInterface } from "../../../models/user-model";
import { FileMetadateInterface } from "../../../models/file-model";
import ForbiddenError from "../../../utils/ForbiddenError";
import env from "../../../enviroment/env";
import { getStorageActions } from "../actions/helper-actions";
import { createGenericParams } from "./storageHelper";
import { getFSStoragePath } from "../../../utils/getFSStoragePath";
import getFileSize from "./getFileSize";

const storageActions = getStorageActions();

export type StoredUpload = {
  /** Storage location and encryption IV, ready for the file's metadata. */
  metadata: Pick<FileMetadateInterface, "IV" | "filePath" | "s3ID">;
  /** Plaintext bytes received (measured, not taken from the client). */
  size: number;
  /** The value for the file document's length field. */
  length: number;
};

/** Removes a stored blob; logs instead of throwing (used in cleanup). */
export const removeStoredBlob = async (
  metadata: Pick<FileMetadateInterface, "filePath" | "s3ID">
) => {
  try {
    await storageActions.removeChunks(
      createGenericParams({ filePath: metadata.filePath, Key: metadata.s3ID })
    );
  } catch (e) {
    console.log("Could not remove stored blob", e);
  }
};

const waitForClose = (stream: NodeJS.WritableStream) =>
  new Promise<void>((resolve) => {
    const writable = stream as NodeJS.WritableStream & {
      closed?: boolean;
      destroy?: (e?: Error) => void;
    };
    if (writable.closed) return resolve();
    const timer = setTimeout(resolve, 5000);
    writable.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });

/**
 * Encrypts an incoming upload stream into storage (the stored format is
 * unchanged: AES-256-CBC with a random IV, key = sha256 of the user's data
 * key). Returns a promise for the stored blob and an abort function. On any
 * error, or when aborted, the partial blob is removed before the promise
 * rejects, so a failed upload leaves nothing behind in storage.
 */
export const storeEncryptedUpload = (
  user: UserInterface,
  fileStream: Readable
) => {
  const password = user.getEncryptionKey();

  if (!password) throw new ForbiddenError("Invalid Encryption Key");

  const randomFilenameID = uuid.v4();
  const initVect = crypto.randomBytes(16);
  const CIPHER_KEY = crypto.createHash("sha256").update(password).digest();
  const cipher = crypto.createCipheriv("aes256", CIPHER_KEY, initVect);

  const metadata: StoredUpload["metadata"] = { IV: initVect };
  if (env.dbType === "fs") {
    metadata.filePath = getFSStoragePath() + randomFilenameID;
  } else {
    metadata.s3ID = randomFilenameID;
  }

  let size = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _, callback) {
      size += chunk.length;
      callback(null, chunk);
    },
  });

  const { writeStream, emitter } = storageActions.createWriteStream(
    metadata,
    counter,
    randomFilenameID
  );

  let settled = false;
  let abort: (e: Error) => void = () => {};

  const promise = new Promise<StoredUpload>((resolve, reject) => {
    const fail = async (e: Error) => {
      if (settled) return;
      settled = true;
      fileStream.unpipe();
      // Keep draining the request so the multipart parser can finish.
      fileStream.resume();
      counter.destroy();
      cipher.destroy();
      writeStream.destroy();
      await waitForClose(writeStream);
      await removeStoredBlob(metadata);
      reject(e);
    };
    abort = (e: Error) => {
      fail(e);
    };

    const done = async () => {
      if (settled) return;
      settled = true;
      try {
        const length =
          env.dbType === "fs" && metadata.filePath
            ? await getFileSize(metadata.filePath)
            : size;
        resolve({ metadata, size, length });
      } catch (e) {
        await removeStoredBlob(metadata);
        reject(e);
      }
    };

    fileStream.on("error", fail);
    counter.on("error", fail);
    cipher.on("error", fail);
    writeStream.on("error", fail);

    if (emitter) {
      emitter.on("finish", done);
      emitter.on("error", fail);
    } else {
      writeStream.on("finish", done);
    }

    fileStream.pipe(counter).pipe(cipher).pipe(writeStream);
  });

  return { promise, abort: (e: Error) => abort(e) };
};
