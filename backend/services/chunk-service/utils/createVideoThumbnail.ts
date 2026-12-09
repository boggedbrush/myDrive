import crypto from "crypto";
import ThumbnailDB from "../../../db/postgres/thumbnailDB";
import FileDB from "../../../db/postgres/fileDB";
import sharp from "sharp";
import { FileInterface } from "../../../models/file-model";
import { UserInterface } from "../../../models/user-model";
import fs from "fs";
import env from "../../../enviroment/env";
import ffmpeg from "fluent-ffmpeg";
import tempCreateVideoThumbnail, {
  discardThumbnail,
} from "./tempCreateVideoThumbnail";
import { writeSettled } from "../actions/S3-actions";
import { FilesystemActions } from "../actions/file-system-actions";
import { createGenericParams } from "./storageHelper";
import { getStorageActions } from "../actions/helper-actions";
import { getFSStoragePath } from "../../../utils/getFSStoragePath";

const storageActions = getStorageActions();
const thumbnailDB = new ThumbnailDB();
const fileDB = new FileDB();

const attemptToRemoveChunks = async (
  file: FileInterface,
  thumbnailFilename: string
) => {
  try {
    const readStreamParams = createGenericParams({
      filePath: getFSStoragePath() + thumbnailFilename,
      Key: thumbnailFilename,
    });
    await storageActions.removeChunks(readStreamParams);
  } catch (e) {
    console.log("error removing chunks", e);
  }
};

const createVideoThumbnail = (
  file: FileInterface,
  filename: string,
  user: UserInterface
) => {
  return new Promise<FileInterface>((resolve) => {
    try {
      const password = user.getEncryptionKey();

      let CIPHER_KEY = crypto.createHash("sha256").update(password!).digest();

      const thumbnailFilename = crypto.randomUUID();

      const readStreamParams = createGenericParams({
        filePath: file.metadata.filePath,
        Key: file.metadata.s3ID,
      });

      const readStream = storageActions.createReadStream(readStreamParams);

      const { writeStream, emitter } = storageActions.createWriteStream(
        readStreamParams,
        readStream,
        thumbnailFilename
      );

      const decipher = crypto.createDecipheriv(
        "aes256",
        CIPHER_KEY,
        file.metadata.IV
      );

      const thumbnailIV = crypto.randomBytes(16);

      const thumbnailCipher = crypto.createCipheriv(
        "aes256",
        CIPHER_KEY,
        thumbnailIV
      );

      let error = false;

      // Any failure: stop the pipeline, remove whatever was stored for the
      // thumbnail once storage is done with it, and answer with the file as
      // it is (an ffmpeg failure may still get a thumbnail via the temp
      // directory fallback).
      const fail = async (e: unknown, tryTempDirectory: boolean) => {
        if (error) return;
        error = true;
        console.log("thumbnail stream error", e);
        (readStream as unknown as { destroy?: () => void }).destroy?.();
        writeStream.destroy?.();
        await writeSettled(writeStream, emitter);
        await attemptToRemoveChunks(file, thumbnailFilename);
        if (
          tryTempDirectory &&
          env.tempDirectory &&
          env.tempVideoThumbnailLimit > file.length
        ) {
          resolve(await tempCreateVideoThumbnail(file, filename, user));
        } else {
          resolve(file);
        }
      };
      const handleError = (e: Error) => {
        fail(e, false);
      };

      readStream.on("error", handleError);

      decipher.on("error", handleError);

      writeStream.on("error", handleError);

      thumbnailCipher.on("error", handleError);

      emitter?.on("error", handleError);

      const decryptedReadStream = readStream.pipe(decipher);

      const handleFinish = async () => {
        if (error) return;
        let thumbnailID: string | null = null;
        try {
          const thumbnail = await thumbnailDB.createThumbnail({
            name: filename,
            owner: user._id,
            IV: thumbnailIV,
            path: getFSStoragePath() + thumbnailFilename,
            s3ID: thumbnailFilename,
          });
          thumbnailID = thumbnail._id;

          const updatedFile = await fileDB.setVideoThumbnail(
            file._id,
            user._id,
            thumbnail._id
          );

          // The file was deleted while its thumbnail was made.
          if (!updatedFile) throw new Error("Thumbnail Not Set");

          resolve(updatedFile);
        } catch (e) {
          console.log("thumbnail error", e);
          await discardThumbnail(user, thumbnailID, thumbnailFilename);
          resolve(file);
        }
      };

      if (emitter) {
        emitter.on("finish", async () => {
          await handleFinish();
        });
      }

      ffmpeg(decryptedReadStream, {
        timeout: 60,
      })
        .seek(1)
        .format("image2pipe")
        .outputOptions([
          "-f image2pipe",
          "-vframes 1",
          "-vf scale='if(gt(iw,ih),600,-1):if(gt(ih,iw),300,-1)'",
        ])
        .on("start", (command) => {})
        .on("end", async (err) => {
          if (!emitter) {
            await handleFinish();
          }
        })
        .on("error", (err) => {
          fail(err, true);
        })
        .pipe(thumbnailCipher)
        .pipe(writeStream, { end: true });
    } catch (e) {
      console.log("thumbnail error", e);
      resolve(file);
    }
  });
};

export default createVideoThumbnail;
