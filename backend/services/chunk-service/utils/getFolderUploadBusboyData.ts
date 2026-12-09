import { Readable } from "stream";
import { UserInterface } from "../../../models/user-model";
import { RequestTypeFullUser } from "../../../controllers/file-controller";
import BadRequestError from "../../../utils/BadRequestError";
import {
  removeStoredBlob,
  storeEncryptedUpload,
  StoredUpload,
} from "./storeUpload";

export type FolderUploadEntry = {
  name: string;
  size: number;
  type: string;
  path: string;
  index: number;
};

export type StoredFolderUploadEntry = FolderUploadEntry & {
  stored: StoredUpload;
};

/**
 * Reads a folder upload: a "file-data" JSON field per file ({ name, path,
 * index, ... }), "total-files", "parent", and one file part per file whose
 * multipart filename is its index. Every file is stored encrypted as it
 * arrives. If anything fails or the client aborts, every blob stored for
 * the request is removed before the promise rejects.
 */
const getFolderBusboyData = (
  busboy: any,
  user: UserInterface,
  req: RequestTypeFullUser
) =>
  new Promise<{ entries: StoredFolderUploadEntry[]; parent: string }>(
    (resolve, reject) => {
      if (!busboy) {
        reject(new BadRequestError("Expected a multipart upload"));
        return;
      }

      const fileDataMap = new Map<string, FolderUploadEntry>();
      const uploads: {
        index: string;
        upload: ReturnType<typeof storeEncryptedUpload>;
      }[] = [];
      let parent = "/";
      let parsed = false;
      let failed = false;

      const removeAll = async () => {
        for (const { upload } of uploads) {
          await upload.promise.then(
            (stored) => removeStoredBlob(stored.metadata),
            () => {}
          );
        }
      };

      const fail = async (e: Error) => {
        if (failed) return;
        failed = true;
        for (const { upload } of uploads) upload.abort(e);
        await removeAll();
        reject(e);
      };

      const finish = async () => {
        if (failed) return;
        const entries: StoredFolderUploadEntry[] = [];
        for (const { index, upload } of uploads) {
          let stored: StoredUpload;
          try {
            stored = await upload.promise;
          } catch (e) {
            fail(e as Error);
            return;
          }
          const data = fileDataMap.get(index);
          if (!data || typeof data.path !== "string") {
            fail(new BadRequestError("Missing file data for an uploaded file"));
            return;
          }
          entries.push({ ...data, stored });
        }
        if (failed) return;
        if (!entries.length) {
          failed = true;
          reject(new BadRequestError("No files in the upload"));
          return;
        }
        resolve({ entries, parent });
      };

      busboy.on("field", (field: string, val: string) => {
        if (typeof val !== "string" || val === "undefined") return;
        if (field === "file-data") {
          try {
            const fileData = JSON.parse(val);
            fileDataMap.set(String(fileData.index), fileData);
          } catch (e) {
            fail(new BadRequestError("Invalid file data"));
          }
        } else if (field === "parent" && val) {
          parent = val;
        }
      });

      busboy.on(
        "file",
        (_: string, fileStream: Readable, info: { filename: string }) => {
          if (failed) {
            fileStream.resume();
            return;
          }
          try {
            const upload = storeEncryptedUpload(user, fileStream);
            uploads.push({ index: info.filename, upload });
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
        if (!parsed && !req.complete) fail(new Error("Upload aborted"));
      });

      req.pipe(busboy);
    }
  );

export default getFolderBusboyData;
