import { UserInterface } from "../../../models/user-model";
import { Response } from "express";
import ForbiddenError from "../../../utils/ForbiddenError";
import NotFoundError from "../../../utils/NotFoundError";
import crypto from "crypto";
import { createGenericParams } from "./storageHelper";
import { getStorageActions } from "../actions/helper-actions";
import { sendStream } from "./getFileData";

import ThumbnailDB from "../../../db/mongoDB/thumbnailDB";

const thumbnailDB = new ThumbnailDB();

const storageActions = getStorageActions();

/** Sends a decrypted thumbnail (see sendStream for errors and aborts). */
const getThumbnailData = async (
  res: Response,
  thumbnailID: string,
  user: UserInterface
) => {
  const thumbnail = await thumbnailDB.getThumbnailInfo(
    user._id.toString(),
    thumbnailID
  );

  if (!thumbnail) throw new NotFoundError("Thumbnail Not Found");

  const password = user.getEncryptionKey();

  if (!password) throw new ForbiddenError("Invalid Encryption Key");

  const readStream = storageActions.createReadStream(
    createGenericParams({
      filePath: thumbnail.path,
      Key: thumbnail.s3ID,
    })
  );

  const CIPHER_KEY = crypto.createHash("sha256").update(password).digest();

  const decipher = crypto.createDecipheriv("aes256", CIPHER_KEY, thumbnail.IV);

  await sendStream(res, [readStream, decipher]);
};

export default getThumbnailData;
