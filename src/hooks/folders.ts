import { UseQueryResult, useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";
import {
  getFolderInfoAPI,
  getFoldersListAPI,
  getMoveFolderListAPI,
} from "../api/foldersAPI";
import { useUtils } from "./utils";
import { FolderInterface } from "../types/folders";
import { useAppSelector } from "./store";

export const useFolders = (enabled = true) => {
  const params = useParams();
  const sortBy = useAppSelector((state) => state.filter.sortBy);
  const { isTrash } = useUtils();
  const foldersReactQuery: UseQueryResult<FolderInterface[]> = useQuery({
    queryKey: [
      "folders",
      {
        parent: params.id || "/",
        search: params.query || "",
        sortBy,
        limit: undefined,
        trashMode: isTrash,
      },
    ],
    queryFn: getFoldersListAPI,
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return { ...foldersReactQuery };
};

export const useRootFolders = () => {
  const sortBy = useAppSelector((state) => state.filter.sortBy);
  const foldersReactQuery: UseQueryResult<FolderInterface[]> = useQuery({
    queryKey: [
      "folders",
      {
        parent: "/",
        search: "",
        sortBy,
        limit: undefined,
        trashMode: false,
      },
    ],
    queryFn: getFoldersListAPI,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return { ...foldersReactQuery };
};

export const useFolder = (enabled = true) => {
  const params = useParams();
  const folderQuery = useQuery({
    queryKey: [
      "folder",
      {
        id: params.id,
      },
    ],
    queryFn: getFolderInfoAPI,
    enabled,
  });

  return { ...folderQuery };
};

export const useMoveFolders = (
  parent: string,
  search: string,
  folderIDs?: string[],
  enabled = true,
) => {
  const params = useParams();
  const moveFoldersQuery = useQuery({
    queryKey: [
      "move-folder-list",
      {
        parent,
        search,
        folderIDs,
        currentParent: params.id || "/",
      },
    ],
    queryFn: getMoveFolderListAPI,
    enabled,
  });

  return { ...moveFoldersQuery };
};
