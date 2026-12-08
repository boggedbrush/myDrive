import { useCallback } from "react";
import { toast } from "react-toastify";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { resetMultiSelect, setMoveModal } from "../../reducers/selected";
import {
  deleteMultiAPI,
  restoreMultiAPI,
  trashMultiAPI,
} from "../../api/filesAPI";
import { useFiles, useQuickFiles, useStorageUsage } from "../../hooks/files";
import { useFolders } from "../../hooks/folders";
import {
  deleteItemsPopup,
  restoreItemsPopup,
  trashItemsPopup,
} from "../../popups/file";
import { downloadZIPAPI } from "../../api/foldersAPI";

/**
 * Bulk actions on the current multi-selection. Shared by the selection
 * toolbar and the context menu's multi-selection variant.
 */
export const useMultiSelectActions = () => {
  const dispatch = useAppDispatch();
  const multiSelectMap = useAppSelector(
    (state) => state.selected.multiSelectMap
  );
  const { refetch: refetchFiles } = useFiles(false);
  const { refetch: refetchFolders } = useFolders(false);
  const { refetch: refetchQuickFiles } = useQuickFiles(false);
  const { refetch: refetchStorageUsage } = useStorageUsage(false);

  const clearSelection = useCallback(() => {
    dispatch(resetMultiSelect());
  }, [dispatch]);

  const reload = () => {
    refetchFiles();
    refetchFolders();
    refetchQuickFiles();
    refetchStorageUsage();
    clearSelection();
  };

  const trashItems = async () => {
    try {
      const result = await trashItemsPopup();
      if (!result) return;
      await toast.promise(trashMultiAPI(Object.values(multiSelectMap)), {
        pending: "Trashing...",
        success: "Trashed",
        error: "Error Trashing",
      });
      reload();
    } catch (e) {
      console.log("Error Trashing Items", e);
    }
  };

  const deleteItems = async () => {
    try {
      const result = await deleteItemsPopup();
      if (!result) return;
      await toast.promise(deleteMultiAPI(Object.values(multiSelectMap)), {
        pending: "Deleting...",
        success: "Deleted",
        error: "Error Deleting",
      });
      reload();
    } catch (e) {
      console.log("Error Deleting Items", e);
    }
  };

  const restoreItems = async () => {
    try {
      const result = await restoreItemsPopup();
      if (!result) return;
      await toast.promise(restoreMultiAPI(Object.values(multiSelectMap)), {
        pending: "Restoring...",
        success: "Restored",
        error: "Error Restoring",
      });
      reload();
    } catch (e) {
      console.log("Error Restoring Items", e);
    }
  };

  const moveItems = () => {
    dispatch(setMoveModal({ type: "multi-select", file: null, folder: null }));
  };

  const downloadItems = () => {
    const folders: string[] = [];
    const files: string[] = [];
    for (const key of Object.keys(multiSelectMap)) {
      const item = multiSelectMap[key];
      if (item.type === "folder") folders.push(item.id);
      else files.push(item.id);
    }
    downloadZIPAPI(folders, files);
  };

  return {
    clearSelection,
    trashItems,
    deleteItems,
    restoreItems,
    moveItems,
    downloadItems,
  };
};
