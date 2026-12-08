import type { CancelTokenSource } from "axios";

interface MapType {
  [key: string]: CancelTokenSource;
}

const cancelTokens: MapType = {};

export const addFileUploadCancelToken = (
  id: string,
  cancelToken: CancelTokenSource
) => {
  cancelTokens[id] = cancelToken;
};

export const removeFileUploadCancelToken = (id: string) => {
  delete cancelTokens[id];
};

export const getCancelToken = (id: string) => {
  return cancelTokens[id];
};

export const cancelAllFileUploads = () => {
  for (const key in cancelTokens) {
    cancelTokens[key].cancel();
    delete cancelTokens[key];
  }
};
