import fs from "fs";

/** Size in bytes of a stored file; rejects when it cannot be read. */
const getFileSize = (path: string) => {
  return new Promise<number>((resolve, reject) => {
    fs.stat(path, (error, stats) => {
      if (error) {
        reject(error);
        return;
      }

      resolve(stats.size);
    });
  });
};

export default getFileSize;
