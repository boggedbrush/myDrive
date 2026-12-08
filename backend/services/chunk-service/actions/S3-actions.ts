import s3 from "../../../db/connections/s3";
import env from "../../../enviroment/env";
import { GenericParams, IStorageActions } from "../store-types";
import internal, { EventEmitter } from "stream";
import { PassThrough } from "stream";
import stream from "stream";

class S3Actions implements IStorageActions {
  getAuth() {
    return { s3Storage: s3, bucket: env.s3Bucket! };
  }

  createReadStream(params: GenericParams): internal.Readable {
    if (!params.Key) throw new Error("S3 not configured");
    const { s3Storage, bucket } = this.getAuth();
    const s3ReadableStream = s3Storage
      .getObject({ Key: params.Key, Bucket: bucket })
      .createReadStream();
    return s3ReadableStream;
  }

  createReadStreamWithRange(
    params: GenericParams,
    start: number,
    end: number
  ): internal.Readable {
    if (!params.Key) throw new Error("S3 not configured");
    const range = `bytes=${start}-${end}`;
    const { s3Storage, bucket } = this.getAuth();
    const s3ReadableStream = s3Storage
      .getObject({ Key: params.Key, Bucket: bucket, Range: range })
      .createReadStream();
    return s3ReadableStream;
  }

  /** Deletes the object. An object that is already gone counts as deleted. */
  removeChunks(params: GenericParams) {
    return new Promise<void>((resolve, reject) => {
      if (!params.Key) {
        // No object was ever recorded for this item.
        resolve();
        return;
      }
      const { s3Storage, bucket } = this.getAuth();
      s3Storage.deleteObject({ Key: params.Key, Bucket: bucket }, (err) => {
        if (err && err.code !== "NoSuchKey" && err.statusCode !== 404) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  }
  /** Whether the object exists. */
  exists(params: GenericParams) {
    return new Promise<boolean>((resolve, reject) => {
      if (!params.Key) return resolve(false);
      const { s3Storage, bucket } = this.getAuth();
      s3Storage.headObject({ Key: params.Key, Bucket: bucket }, (err) => {
        if (!err) return resolve(true);
        if (err.code === "NotFound" || err.statusCode === 404) {
          return resolve(false);
        }
        reject(err);
      });
    });
  }
  /** The 16 stored bytes at `start` (the CBC IV for the next block). */
  getPrevIV(params: GenericParams, start: number) {
    return new Promise<Buffer>((resolve, reject) => {
      if (!params.Key) {
        reject(new Error("S3 not configured"));
        return;
      }
      const { s3Storage, bucket } = this.getAuth();
      const range = `bytes=${start}-${start + 15}`;

      const chunks: Buffer[] = [];
      const stream = s3Storage
        .getObject({ Key: params.Key, Bucket: bucket, Range: range })
        .createReadStream();

      stream.on("data", (data) => chunks.push(data as Buffer));
      stream.on("error", reject);
      stream.on("end", () => {
        const iv = Buffer.concat(chunks);
        if (iv.length !== 16) reject(new Error("Stored file is too short"));
        else resolve(iv);
      });
    });
  }
  createWriteStream = (
    params: GenericParams,
    readStream: NodeJS.ReadableStream,
    randomID: string
  ) => {
    const passThrough = new stream.PassThrough();
    const emitter = new EventEmitter();

    const { s3Storage, bucket } = this.getAuth();

    s3Storage.upload(
      { Bucket: bucket, Body: passThrough, Key: randomID },
      (err) => {
        if (err) {
          emitter.emit("error", err);
          return;
        }
        emitter.emit("finish");
      }
    );

    return { writeStream: passThrough, emitter };
  };
}

export { S3Actions };
