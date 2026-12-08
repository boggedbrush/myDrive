import {
  InfiniteData,
  UseInfiniteQueryResult,
  UseQueryResult,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useParams } from "react-router";
import {
  FilesPageParam,
  QueryKeyParams,
  getFilesListAPI,
  getQuickFilesListAPI,
  getStorageUsageAPI,
  getSuggestedListAPI,
  uploadFileAPI,
} from "../api/filesAPI";
import { useAppDispatch, useAppSelector } from "./store";
import { useUtils } from "./utils";
import { FileInterface } from "../types/file";
import { v4 as uuid } from "uuid";
import axiosNonInterceptor, { AxiosProgressEvent } from "axios";
import {
  addFileUploadCancelToken,
  removeFileUploadCancelToken,
} from "../utils/cancelTokenManager";
import debounce from "../utils/debounce";
import { addUpload, editUpload } from "../reducers/uploader";
import { uploadFolderAPI } from "../api/foldersAPI";
import { invalidateDriveQueries } from "./itemMutations";
import { showSnackbar } from "../components/ui";
import { apiErrorMessage } from "../utils/apiError";

/** Tells the user why an upload failed (nothing for one they cancelled). */
const reportUploadError = (e: unknown, name: string) => {
  if (axiosNonInterceptor.isCancel(e)) return;
  showSnackbar(apiErrorMessage(e, `Couldn’t upload “${name}”. Try again.`));
};

export const useFiles = (enabled = true) => {
  const params = useParams();
  // TODO: Remove any
  const browserSortBy = useAppSelector((state) => state.filter.sortBy);
  const mediaSortBy = useAppSelector((state) => state.filter.mediaSortBy);
  const mediaFilter = useAppSelector((state) => state.filter.mediaFilter);
  const { isTrash, isMedia, isRecent, isStorage } = useUtils();
  const sortBy = isMedia ? mediaSortBy : browserSortBy;
  const limit = isMedia || isStorage ? 100 : 50;
  const effectiveSortBy = isRecent
    ? "date_desc"
    : isStorage
      ? "size_desc"
      : sortBy;
  const filesReactQuery: UseInfiniteQueryResult<
    InfiniteData<FileInterface[], FilesPageParam | null>
  > = useInfiniteQuery({
    queryKey: [
      "files",
      {
        parent: params.id || "/",
        search: params.query || "",
        sortBy: effectiveSortBy,
        limit,
        trashMode: isTrash,
        mediaMode: isMedia,
        mediaFilter: mediaFilter,
        allFiles: isRecent || isStorage,
      },
    ] as [string, QueryKeyParams],
    queryFn: getFilesListAPI,
    initialPageParam: null as FilesPageParam | null,
    getNextPageParam: (lastPage, pages): FilesPageParam | undefined => {
      const lastElement = lastPage[lastPage.length - 1];
      const hasPageWithoutMaxItemLength = pages.some(
        (page) => page.length < limit,
      );
      if (!lastElement || hasPageWithoutMaxItemLength) return undefined;
      if (isStorage) return undefined;
      return {
        startAtDate: lastElement.uploadDate,
        startAtName: lastElement.filename,
      };
    },
    getPreviousPageParam: (firstPage): FilesPageParam | undefined => {
      const firstElement = firstPage[0];
      if (!firstElement) return undefined;
      return {
        startAtDate: firstElement.uploadDate,
        startAtName: firstElement.filename,
      };
    },
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return { ...filesReactQuery };
};

export const useQuickFiles = (enabled = true) => {
  const quickFilesQuery: UseQueryResult<FileInterface[]> = useQuery({
    queryKey: ["quickFiles"],
    queryFn: getQuickFilesListAPI,
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return { ...quickFilesQuery };
};

export const useStorageUsage = (enabled = true) => {
  return useQuery({
    queryKey: ["storageUsage"],
    queryFn: getStorageUsageAPI,
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
};

export const useSearchSuggestions = (searchText: string) => {
  const { isTrash, isMedia } = useUtils();
  const searchQuery = useQuery({
    queryKey: [
      "search",
      {
        searchText,
        trashMode: isTrash,
        mediaMode: isMedia,
      },
    ],
    queryFn: getSuggestedListAPI,
    enabled: searchText.length !== 0,
  });

  return { ...searchQuery };
};

export const useUploader = () => {
  const dispatch = useAppDispatch();
  const params = useParams();
  const queryClient = useQueryClient();
  const refreshLists = () => invalidateDriveQueries(queryClient);

  const uploadFiles = (files: FileList | File[]) => {
    for (let i = 0; i < files.length; i++) {
      const parent = params.id || "/";

      const currentFile = files[i];
      const currentID = uuid();

      const CancelToken = axiosNonInterceptor.CancelToken;
      const source = CancelToken.source();

      addFileUploadCancelToken(currentID, source);

      // One debounced progress update per file, cancelled when it settles so a
      // late update cannot overwrite the final state.
      const debounceDispatch = debounce(dispatch, 200);

      const config = {
        headers: {
          "Content-Type": "multipart/form-data",
          "Transfere-Encoding": "chunked",
        },
        onUploadProgress: (progressEvent: AxiosProgressEvent) => {
          const currentProgress = Math.round(
            (progressEvent.loaded / (progressEvent.total || progressEvent.loaded || 1)) * 100,
          );

          if (currentProgress !== 100) {
            debounceDispatch(
              editUpload({
                id: currentID,
                updateData: { progress: currentProgress },
              }),
            );
          }
        },
        cancelToken: source.token,
      };

      dispatch(
        addUpload({
          id: currentID,
          progress: 0,
          name: currentFile.name,
          completed: false,
          canceled: false,
          size: currentFile.size,
          type: "file",
        }),
      );

      const data = new FormData();

      data.append("filename", currentFile.name);
      data.append("parent", parent);
      data.append("currentID", currentID);
      data.append("size", currentFile.size.toString());
      data.append("file", currentFile);

      uploadFileAPI(data, config)
        .then(() => {
          debounceDispatch.cancel();
          dispatch(
            editUpload({
              id: currentID,
              updateData: { completed: true, progress: 100 },
            }),
          );
          removeFileUploadCancelToken(currentID);
          refreshLists();
        })
        .catch((e) => {
          debounceDispatch.cancel();
          console.log("Error uploading file", e);
          reportUploadError(e, currentFile.name);
          dispatch(
            editUpload({
              id: currentID,
              updateData: { canceled: true },
            }),
          );
          removeFileUploadCancelToken(currentID);
        });
    }
  };

  const uploadFolder = (files: FileList | File[]) => {
    const data = new FormData();

    const parent = params.id || "/";

    data.append("parent", parent);

    if (files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const currentFile = files[i];
      data.append(
        "file-data",
        JSON.stringify({
          name: currentFile.name,
          size: currentFile.size,
          type: currentFile.type,
          path: currentFile.webkitRelativePath,
          index: i,
        }),
      );
    }

    const firstItemPath = files[0].webkitRelativePath;
    const firstItemPathSplit = firstItemPath.split("/");

    const parentName = firstItemPathSplit[0];

    data.append("total-files", files.length.toString());

    for (let i = 0; i < files.length; i++) {
      const currentFile = files[i];
      data.append("file", currentFile, i.toString());
    }

    const CancelToken = axiosNonInterceptor.CancelToken;
    const source = CancelToken.source();

    const config = {
      headers: {
        "Content-Type": "multipart/form-data",
        "Transfere-Encoding": "chunked",
      },
      cancelToken: source.token,
    };

    const currentID = uuid();

    dispatch(
      addUpload({
        id: currentID,
        progress: 0,
        name: parentName,
        completed: false,
        canceled: false,
        size: 100,
        type: "folder",
      }),
    );

    uploadFolderAPI(data, config)
      .then(() => {
        dispatch(
          editUpload({
            id: currentID,
            updateData: { completed: true, progress: 100 },
          }),
        );
        removeFileUploadCancelToken(currentID);
        refreshLists();
      })
      .catch((e) => {
        console.log("Error uploading folder", e);
        reportUploadError(e, parentName);
        dispatch(
          editUpload({
            id: currentID,
            updateData: { canceled: true },
          }),
        );
        removeFileUploadCancelToken(currentID);
      });
  };

  return { uploadFiles, uploadFolder };
};
