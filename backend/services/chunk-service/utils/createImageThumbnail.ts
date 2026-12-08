import crypto from "crypto";
import Thumbnail from "../../../models/thumbnail-model";
import sharp from "sharp";
import { FileInterface } from "../../../models/file-model";
import { UserInterface } from "../../../models/user-model";
import env from "../../../enviroment/env";
import { createGenericParams } from "./storageHelper";
import { writeSettled } from "../actions/S3-actions";
import { FilesystemActions } from "../actions/file-system-actions";
import { EventEmitter } from "stream";
import FileDB from "../../../db/mongoDB/fileDB";
import { getStorageActions } from "../actions/helper-actions";
import { getFSStoragePath } from "../../../utils/getFSStoragePath";

const fileDB = new FileDB();

const storageActions = getStorageActions();

const processData = (
  file: FileInterface,
  filename: string,
  user: UserInterface
) => {
  const eventEmitter = new EventEmitter();

  try {
    const password = user.getEncryptionKey();

    let CIPHER_KEY = crypto.createHash("sha256").update(password!).digest();

    const thumbnailFilename = crypto.randomUUID();

    const thumbnailIV = crypto.randomBytes(16);

    const params = createGenericParams({
      filePath: file.metadata.filePath,
      Key: file.metadata.s3ID,
    });

    const readStream = storageActions.createReadStream(params);

    const { writeStream, emitter } = storageActions.createWriteStream(
      params,
      readStream,
      thumbnailFilename
    );

    const decipher = crypto.createDecipheriv(
      "aes256",
      CIPHER_KEY,
      file.metadata.IV
    );

    const imageResize = sharp().resize(300);

    let failed = false;
    let thumbnailBytes = 0;
    imageResize.on("data", (chunk: Buffer) => {
      thumbnailBytes += chunk.length;
    });

    const handleFinish = async () => {
      if (failed) return;
      if (thumbnailBytes === 0) {
        handleError(new Error("The image could not be read"));
        return;
      }
      try {
        const thumbnailModel = new Thumbnail({
          name: filename,
          owner: user._id,
          IV: thumbnailIV,
          path: getFSStoragePath() + thumbnailFilename,
          s3ID: thumbnailFilename,
        });

        await thumbnailModel.save();

        const updatedFile = await fileDB.setThumbnail(
          file._id!.toString(),
          thumbnailModel._id.toString()
        );

        if (!updatedFile) {
          await Thumbnail.deleteOne({ _id: thumbnailModel._id });
          throw new Error("Thumbnail Not Set");
        }

        eventEmitter.emit("finish", updatedFile);
      } catch (e) {
        handleError(e as Error);
      }
    };

    // A file that is not a readable image gets no thumbnail: stop the
    // pipeline and remove whatever was written for it.
    const handleError = (e: Error) => {
      if (failed) return;
      failed = true;
      readStream.unpipe?.();
      (readStream as unknown as { destroy?: () => void }).destroy?.();
      writeStream.destroy?.();
      // Remove the thumbnail blob once storage is done with it (an S3
      // upload that is already complete would otherwise leave its object).
      writeSettled(writeStream, emitter)
        .then(() =>
          storageActions.removeChunks(
            createGenericParams({
              filePath: getFSStoragePath() + thumbnailFilename,
              Key: thumbnailFilename,
            })
          )
        )
        .catch(() => {})
        .finally(() => eventEmitter.emit("error", e));
    };

    readStream.on("error", handleError);

    writeStream.on("error", handleError);

    decipher.on("error", handleError);

    imageResize.on("error", handleError);

    const thumbnailCipher = crypto.createCipheriv(
      "aes256",
      CIPHER_KEY,
      thumbnailIV
    );

    thumbnailCipher.on("error", handleError);

    readStream
      .pipe(decipher)
      .pipe(imageResize)
      .pipe(thumbnailCipher)
      .pipe(writeStream);

    if (emitter) {
      emitter.on("finish", handleFinish);
      emitter.on("error", handleError);
    } else {
      writeStream.on("finish", handleFinish);
    }
  } catch (e) {
    // Reported once the caller has attached its listeners.
    process.nextTick(() => eventEmitter.emit("error", e));
  }

  return eventEmitter;
};

const createThumbnail = (
  file: FileInterface,
  filename: string,
  user: UserInterface
) => {
  return new Promise<FileInterface>((resolve, _) => {
    const eventEmitter = processData(file, filename, user);
    eventEmitter.on("error", (e) => {
      console.log("Error creating thumbnail", e);
      resolve(file);
    });
    eventEmitter.on("finish", (updatedFile: FileInterface) => {
      resolve(updatedFile);
    });
  });
};

export default createThumbnail;
