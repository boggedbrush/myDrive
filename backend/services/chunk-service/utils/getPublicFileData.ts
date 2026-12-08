import { Response } from "express";
import ForbiddenError from "../../../utils/ForbiddenError";
import NotFoundError from "../../../utils/NotFoundError";
import crypto from "crypto";
import { createGenericParams } from "./storageHelper";
import { getStorageActions } from "../actions/helper-actions";
import FileDB from "../../../db/mongoDB/fileDB";
import NotAuthorizedError from "../../../utils/NotAuthorizedError";
import UserDB from "../../../db/mongoDB/userDB";
import { attachmentDisposition } from "../../../utils/sanitizeFilename";
import { sendStream } from "./getFileData";

const fileDB = new FileDB();
const userDB = new UserDB();

const storageActions = getStorageActions();

/**
 * One-time links being downloaded right now (by file id). While a download
 * runs, the link answers like a used one; it is used up only when the
 * download completes, so an aborted or failed download leaves it working.
 * This set lives in this server process: with several processes, two
 * downloads of one link that start at the same moment on different
 * processes could both complete.
 */
const oneTimeDownloads = new Set<string>();

/**
 * Sends a file shared by a public or one-time link (no login). The link
 * must match, and a file in the trash is not served. Streams like the
 * logged-in download (see sendStream): a missing blob is a 500 before
 * anything is sent, and a client that goes away closes the read.
 */
const getPublicFileData = async (
  res: Response,
  fileID: string,
  tempToken: string
) => {
  const file = await fileDB.getPublicFile(fileID);

  if (
    !file ||
    !file.metadata.link ||
    file.metadata.link !== tempToken ||
    file.metadata.trashed
  ) {
    throw new NotAuthorizedError("File Not Public");
  }

  const oneTime = file.metadata.linkType === "one";
  const key = file._id.toString();

  if (oneTime) {
    if (oneTimeDownloads.has(key)) {
      throw new NotAuthorizedError("File Not Public");
    }
    oneTimeDownloads.add(key);
  }

  try {
    const user = await userDB.getUserInfo(file.metadata.owner);

    if (!user) throw new NotFoundError("User Not Found");

    const password = user.getEncryptionKey();

    if (!password) throw new ForbiddenError("Invalid Encryption Key");

    const readStream = storageActions.createReadStream(
      createGenericParams({
        filePath: file.metadata.filePath,
        Key: file.metadata.s3ID,
      })
    );

    const CIPHER_KEY = crypto.createHash("sha256").update(password).digest();

    const decipher = crypto.createDecipheriv(
      "aes256",
      CIPHER_KEY,
      file.metadata.IV
    );

    res.set("Content-Type", "binary/octet-stream");
    res.set("Content-Disposition", attachmentDisposition(file.filename));
    res.set("Content-Length", file.metadata.size.toString());

    const completed = await sendStream(res, [readStream, decipher]);

    if (oneTime && completed) {
      await fileDB.removeOneTimePublicLink(fileID, tempToken);
    }
  } finally {
    if (oneTime) oneTimeDownloads.delete(key);
  }
};

export default getPublicFileData;
