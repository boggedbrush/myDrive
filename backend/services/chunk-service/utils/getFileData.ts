import { Response } from "express";
import { Readable, Transform, TransformCallback } from "stream";
import { UserInterface } from "../../../models/user-model";
import ForbiddenError from "../../../utils/ForbiddenError";
import NotFoundError from "../../../utils/NotFoundError";
import crypto from "crypto";
import { createGenericParams } from "./storageHelper";
import { getStorageActions } from "../actions/helper-actions";
import FileDB from "../../../db/mongoDB/fileDB";
import { FileInterface } from "../../../models/file-model";
import { attachmentDisposition } from "../../../utils/sanitizeFilename";

const fileDB = new FileDB();

const storageActions = getStorageActions();

const BLOCK = 16;

const cipherKey = (password: Buffer) =>
  crypto.createHash("sha256").update(password).digest();

/**
 * Passes through `length` bytes after skipping the first `skip` bytes, and
 * ends the stream once they are through.
 */
class ByteWindow extends Transform {
  private skip: number;
  private remaining: number;

  constructor(skip: number, length: number) {
    super();
    this.skip = skip;
    this.remaining = length;
  }

  _transform(chunk: Buffer, _: BufferEncoding, callback: TransformCallback) {
    let data = chunk;
    if (this.skip > 0) {
      const skipped = Math.min(this.skip, data.length);
      data = data.subarray(skipped);
      this.skip -= skipped;
    }
    if (this.remaining > 0 && data.length > 0) {
      const part = data.subarray(0, this.remaining);
      this.remaining -= part.length;
      this.push(part);
    }
    callback();
  }
}

/**
 * Sends the streams' output as the response body. Errors before anything
 * was written reject (so the caller can still answer with an error status);
 * errors after that abort the response, so that a client never takes a
 * truncated body for a complete one. A client that goes away stops the
 * read from storage: every stream is destroyed, which closes the file or
 * the S3 request.
 *
 * Resolves with true once the whole body has been handed to the
 * connection, with false when the response was aborted (by the client or
 * by an error after the headers were sent).
 */
export const sendStream = (res: Response, streams: NodeJS.ReadableStream[]) =>
  new Promise<boolean>((resolve, reject) => {
    let settled = false;
    const last = streams[streams.length - 1] as Readable;

    const destroyAll = () => {
      for (const stream of streams) {
        (stream as Readable).unpipe?.();
        (stream as Readable).destroy?.();
      }
    };

    const fail = (e: Error) => {
      if (settled) return;
      settled = true;
      destroyAll();
      if (res.headersSent) {
        res.destroy(e);
        resolve(false);
      } else {
        reject(e);
      }
    };

    for (const stream of streams) stream.on("error", fail);
    for (let i = 0; i < streams.length - 1; i++) {
      streams[i].pipe(streams[i + 1] as unknown as NodeJS.WritableStream);
    }

    res.on("close", () => {
      if (!res.writableFinished && !settled) {
        settled = true;
        destroyAll();
        resolve(false);
      }
    });
    res.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve(true);
    });

    last.pipe(res);
  });

/**
 * A stream of plaintext bytes start..end (inclusive) of a stored file.
 *
 * Files are AES-256-CBC encrypted as a whole, so the read starts at the
 * cipher block holding `start`, uses the stored block before it as the IV
 * (or the file's IV for the first block), decrypts whole blocks without
 * padding removal and cuts the requested bytes out of the result.
 */
export const createPlaintextRangeStreams = async (
  file: FileInterface,
  password: Buffer,
  start: number,
  end: number
) => {
  const params = createGenericParams({
    filePath: file.metadata.filePath,
    Key: file.metadata.s3ID,
  });

  const alignedStart = start - (start % BLOCK);
  const alignedEnd = end - (end % BLOCK) + BLOCK - 1;

  const iv =
    alignedStart === 0
      ? file.metadata.IV
      : await storageActions.getPrevIV(params, alignedStart - BLOCK);

  const readStream = storageActions.createReadStreamWithRange(
    params,
    alignedStart,
    alignedEnd
  );
  const decipher = crypto.createDecipheriv("aes256", cipherKey(password), iv);
  decipher.setAutoPadding(false);

  return [
    readStream,
    decipher,
    new ByteWindow(start - alignedStart, end - start + 1),
  ] as NodeJS.ReadableStream[];
};

/** Sends the whole decrypted file as a download. */
const getFileData = async (
  res: Response,
  fileID: string,
  user: UserInterface
) => {
  const currentFile = await fileDB.getFileInfo(fileID, user._id.toString());

  if (!currentFile) throw new NotFoundError("File not found");

  const password = user.getEncryptionKey();

  if (!password) throw new ForbiddenError("Invalid Encryption Key");

  const readStreamParams = createGenericParams({
    filePath: currentFile.metadata.filePath,
    Key: currentFile.metadata.s3ID,
  });

  const readStream = storageActions.createReadStream(readStreamParams);

  const decipher = crypto.createDecipheriv(
    "aes256",
    cipherKey(password),
    currentFile.metadata.IV
  );

  res.set("Content-Type", "binary/octet-stream");
  res.set("Content-Disposition", attachmentDisposition(currentFile.filename));
  res.set("Content-Length", currentFile.metadata.size.toString());

  await sendStream(res, [readStream, decipher]);
};

export default getFileData;
