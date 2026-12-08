import s3 from "../../../db/connections/s3";
import env from "../../../enviroment/env";
import { GenericParams, IStorageActions } from "../store-types";
import internal, { EventEmitter } from "stream";
import { PassThrough } from "stream";
import stream from "stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

const isNotFound = (err: unknown) =>
  err instanceof S3ServiceException &&
  (err.name === "NoSuchKey" ||
    err.name === "NotFound" ||
    err.$metadata?.httpStatusCode === 404);

class S3Actions implements IStorageActions {
  getAuth() {
    return { s3Storage: s3, bucket: env.s3Bucket! };
  }

  createReadStream(params: GenericParams): internal.Readable {
    if (!params.Key) throw new Error("S3 not configured");
    const { s3Storage, bucket } = this.getAuth();
    return this.getObjectStream(s3Storage, bucket, params.Key);
  }

  createReadStreamWithRange(
    params: GenericParams,
    start: number,
    end: number
  ): internal.Readable {
    if (!params.Key) throw new Error("S3 not configured");
    const range = `bytes=${start}-${end}`;
    const { s3Storage, bucket } = this.getAuth();
    return this.getObjectStream(s3Storage, bucket, params.Key, range);
  }

  /**
   * A readable stream of the object (or of a byte range of it) that can be
   * returned right away: the request is sent in the background and its body
   * is piped in. Request errors (a missing key, an invalid range, network
   * errors) are emitted as 'error' on the returned stream, and destroying the
   * stream cancels the request.
   */
  private getObjectStream(
    s3Storage: typeof s3,
    bucket: string,
    key: string,
    range?: string
  ): internal.Readable {
    const out = new PassThrough();
    const abortController = new AbortController();
    let body: internal.Readable | undefined;

    out.on("close", () => {
      abortController.abort();
      body?.destroy();
    });

    s3Storage
      .send(
        new GetObjectCommand({ Key: key, Bucket: bucket, Range: range }),
        { abortSignal: abortController.signal }
      )
      .then((response) => {
        if (out.destroyed) {
          (response.Body as internal.Readable | undefined)?.destroy();
          return;
        }
        body = response.Body as internal.Readable;
        body.on("error", (err) => out.destroy(err));
        body.pipe(out);
      })
      .catch((err) => {
        if (!out.destroyed) out.destroy(err);
      });

    return out;
  }

  /** Deletes the object. An object that is already gone counts as deleted. */
  async removeChunks(params: GenericParams) {
    // No object was ever recorded for this item.
    if (!params.Key) return;
    const { s3Storage, bucket } = this.getAuth();
    try {
      await s3Storage.send(
        new DeleteObjectCommand({ Key: params.Key, Bucket: bucket })
      );
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }
  /** Whether the object exists. */
  async exists(params: GenericParams) {
    if (!params.Key) return false;
    const { s3Storage, bucket } = this.getAuth();
    try {
      await s3Storage.send(
        new HeadObjectCommand({ Key: params.Key, Bucket: bucket })
      );
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }
  /** The 16 stored bytes at `start` (the CBC IV for the next block). */
  async getPrevIV(params: GenericParams, start: number) {
    if (!params.Key) throw new Error("S3 not configured");
    const { s3Storage, bucket } = this.getAuth();
    const range = `bytes=${start}-${start + 15}`;

    const response = await s3Storage.send(
      new GetObjectCommand({ Key: params.Key, Bucket: bucket, Range: range })
    );
    const iv = Buffer.from(await response.Body!.transformToByteArray());
    if (iv.length !== 16) throw new Error("Stored file is too short");
    return iv;
  }
  createWriteStream = (
    params: GenericParams,
    readStream: NodeJS.ReadableStream,
    randomID: string
  ) => {
    const passThrough = new stream.PassThrough();
    const emitter = new EventEmitter();

    const { s3Storage, bucket } = this.getAuth();

    // Multipart upload of a stream of unknown length (5 MB parts, up to 4 in
    // flight: the defaults of the previous SDK's managed upload).
    new Upload({
      client: s3Storage,
      params: { Bucket: bucket, Body: passThrough, Key: randomID },
    })
      .done()
      .then(
        () => emitter.emit("finish"),
        (err) => emitter.emit("error", err)
      );

    return { writeStream: passThrough, emitter };
  };
}

export { S3Actions };
