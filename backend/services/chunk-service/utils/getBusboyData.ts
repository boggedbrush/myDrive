import { Readable } from "stream";
import { UserInterface } from "../../../models/user-model";
import { RequestTypeFullUser } from "../../../controllers/file-controller";
import BadRequestError from "../../../utils/BadRequestError";
import {
  removeStoredBlob,
  storeEncryptedUpload,
  StoredUpload,
} from "./storeUpload";

type UploadInfo = {
  stored: StoredUpload;
  filename: string;
  parent: string;
};

/**
 * Reads a single-file upload (multipart fields "parent" and one file part)
 * and stores the file encrypted. Fields may come before or after the file.
 *
 * Exactly one file is accepted per request (the web client sends one per
 * request): a request with more than one file part, or none, is rejected
 * with 400 and nothing it carried is kept. A request that is aborted or
 * fails midway leaves no blob behind.
 */
const uploadFileToStorage = (
  busboy: any,
  user: UserInterface,
  req: RequestTypeFullUser
) =>
  new Promise<UploadInfo>((resolve, reject) => {
    if (!busboy) {
      reject(new BadRequestError("Expected a multipart upload"));
      return;
    }

    let parent = "/";
    let filename = "";
    let extraFiles = false;
    let parsed = false;
    let failed = false;
    let upload: ReturnType<typeof storeEncryptedUpload> | null = null;

    const fail = async (e: Error) => {
      if (failed) return;
      failed = true;
      if (upload) {
        upload.abort(e);
        await upload.promise.then(
          (stored) => removeStoredBlob(stored.metadata),
          () => {}
        );
      }
      reject(e);
    };

    const finish = async () => {
      if (failed) return;
      if (!upload) {
        fail(new BadRequestError("No file in the upload"));
        return;
      }
      let stored: StoredUpload;
      try {
        stored = await upload.promise;
      } catch (e) {
        fail(e as Error);
        return;
      }
      if (failed) return;
      if (extraFiles) {
        await removeStoredBlob(stored.metadata);
        failed = true;
        reject(new BadRequestError("Upload one file per request"));
        return;
      }
      resolve({ stored, filename, parent });
    };

    busboy.on("field", (field: string, val: string) => {
      if (field === "parent" && typeof val === "string" && val) {
        parent = val;
      }
    });

    busboy.on(
      "file",
      (_: string, fileStream: Readable, info: { filename: string }) => {
        if (upload || failed) {
          extraFiles = true;
          fileStream.resume();
          return;
        }
        filename = info.filename;
        // PostgreSQL text cannot hold NUL characters.
        if (typeof filename === "string" && filename.includes("\0")) {
          fileStream.resume();
          fail(new BadRequestError("File name must not contain NUL characters"));
          return;
        }
        try {
          upload = storeEncryptedUpload(user, fileStream);
          upload.promise.catch(fail);
        } catch (e) {
          fileStream.resume();
          fail(e as Error);
        }
      }
    );

    busboy.on("close", () => {
      parsed = true;
      finish();
    });

    // The multipart body cannot be parsed (e.g. a control character in a
    // part header): the client sent a malformed request.
    busboy.on("error", (e: Error) =>
      fail(new BadRequestError(`Malformed upload: ${e.message}`))
    );
    req.on("error", (e: Error) => fail(e));
    req.on("close", () => {
      // The client went away before the whole body arrived.
      if (!parsed && !req.complete) fail(new Error("Upload aborted"));
    });

    req.pipe(busboy);
  });

export default uploadFileToStorage;
