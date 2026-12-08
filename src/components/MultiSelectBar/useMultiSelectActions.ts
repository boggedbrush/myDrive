import { useCallback } from "react";
import { useStore } from "react-redux";
import { useAppDispatch } from "../../hooks/store";
import { resetMultiSelect, setMoveModal } from "../../reducers/selected";
import { RootState } from "../../store/configureStore";
import { downloadZIPAPI } from "../../api/foldersAPI";
import { downloadFileAPI } from "../../api/filesAPI";
import { useItemMutations } from "../../hooks/itemMutations";

/**
 * Bulk actions on the current selection. Shared by the selection toolbar and
 * the context menu's multi-selection variant. The selection is read at call
 * time, so callers never act on a stale copy.
 */
export const useMultiSelectActions = () => {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const mutations = useItemMutations();

  const selection = useCallback(
    () => Object.values(store.getState().selected.multiSelectMap),
    [store]
  );

  const clearSelection = useCallback(() => {
    dispatch(resetMultiSelect());
  }, [dispatch]);

  const trashItems = () => mutations.trash(selection());
  const deleteItems = () => mutations.deleteForever(selection());
  const restoreItems = () => mutations.restore(selection());

  const moveItems = () => {
    dispatch(setMoveModal({ type: "multi-select", file: null, folder: null }));
  };

  const downloadItems = () => {
    const items = selection();
    if (items.length === 1 && items[0].file) {
      downloadFileAPI(items[0].id);
      return;
    }
    const folders: string[] = [];
    const files: string[] = [];
    for (const item of items) {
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
