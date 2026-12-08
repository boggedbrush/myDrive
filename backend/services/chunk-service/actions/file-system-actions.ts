import fs from "fs";
import { UserInterface } from "../../../models/user-model";
import { GenericParams, IStorageActions } from "../store-types";
import env from "../../../enviroment/env";
import { getFSStoragePath } from "../../../utils/getFSStoragePath";

class FilesystemActions implements IStorageActions {
  async getAuth() {
    return {};
  }

  createReadStream(params: GenericParams): NodeJS.ReadableStream {
    if (!params.filePath) throw new Error("File path not configured");
    const fsReadableStream = fs.createReadStream(params.filePath);
    return fsReadableStream;
  }
  createReadStreamWithRange(params: GenericParams, start: number, end: number) {
    if (!params.filePath) throw new Error("File path not configured");
    const fsReadableStream = fs.createReadStream(params.filePath, {
      start,
      end,
    });
    return fsReadableStream;
  }
  /** Deletes the blob. A blob that is already gone counts as deleted. */
  removeChunks(params: GenericParams) {
    return new Promise<void>((resolve, reject) => {
      if (!params.filePath) {
        reject(new Error("File path not configured"));
        return;
      }
      fs.unlink(params.filePath, (err) => {
        if (err && err.code !== "ENOENT") {
          reject(err);
          return;
        }

        resolve();
      });
    });
  }
  /** Whether the blob exists. */
  exists(params: GenericParams) {
    return new Promise<boolean>((resolve) => {
      if (!params.filePath) return resolve(false);
      fs.stat(params.filePath, (err, stats) => resolve(!err && stats.isFile()));
    });
  }
  /** The 16 stored bytes at `start` (the CBC IV for the next block). */
  getPrevIV(params: GenericParams, start: number) {
    return new Promise<Buffer>((resolve, reject) => {
      if (!params.filePath) {
        reject(new Error("File path not configured"));
        return;
      }
      const chunks: Buffer[] = [];
      const stream = fs.createReadStream(params.filePath, {
        start,
        end: start + 15,
      });
      stream.on("data", (data) => chunks.push(data as Buffer));
      stream.on("error", reject);
      stream.on("end", () => {
        const iv = Buffer.concat(chunks);
        if (iv.length !== 16) reject(new Error("Stored file is too short"));
        else resolve(iv);
      });
    });
  }
  uploadFile = (params: GenericParams, stream: NodeJS.ReadableStream) => {
    return new Promise<void>((resolve, reject) => {
      resolve();
    });
  };
  createWriteStream = (
    params: GenericParams,
    stream: NodeJS.ReadableStream,
    randomID: string
  ) => {
    const path = `${getFSStoragePath()}${randomID}`;
    return {
      writeStream: fs.createWriteStream(path),
      emitter: null,
    };
  };
}

export { FilesystemActions };
