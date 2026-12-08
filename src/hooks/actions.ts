/**
 * Single-item actions (context menu, selection toolbar, quick actions,
 * viewers). Trash / restore / delete / move go through useItemMutations so
 * every path shows the same snackbar with Undo.
 */
import { downloadFileAPI, renameFileAPI } from "../api/filesAPI";
import { renameFilePopup } from "../popups/file";
import { renameFolderPopup } from "../popups/folder";
import { FileInterface } from "../types/file";
import { FolderInterface } from "../types/folders";
import { useAppDispatch } from "./store";
import {
  setMoveModal,
  setShareModal,
  updateSelectedItem,
} from "../reducers/selected";
import { downloadZIPAPI, renameFolder } from "../api/foldersAPI";
import { showSnackbar } from "../components/ui";
import { toSelectionItem, useItemMutations } from "./itemMutations";

type UseActionsProps = {
  quickItemMode?: boolean;
};

export const useActions = ({ quickItemMode }: UseActionsProps = {}) => {
  const dispatch = useAppDispatch();
  const mutations = useItemMutations();

  const asItems = (file?: FileInterface | null, folder?: FolderInterface | null) => {
    const item = toSelectionItem(file, folder, quickItemMode);
    return item ? [item] : [];
  };

  const renameItem = async (
    file?: FileInterface | null,
    folder?: FolderInterface | null
  ) => {
    try {
      if (file) {
        const filename = await renameFilePopup(file.filename);
        if (!filename || filename === file.filename) return;
        await renameFileAPI(file._id, filename);
        dispatch(updateSelectedItem({ file: { ...file, filename } }));
      } else if (folder) {
        const name = await renameFolderPopup(folder.name);
        if (!name || name === folder.name) return;
        await renameFolder(folder._id, name);
        dispatch(updateSelectedItem({ folder: { ...folder, name } }));
      } else {
        return;
      }
    } catch (e) {
      console.log("Error renaming", e);
      showSnackbar("Couldn’t rename. Try again.");
    }
    mutations.invalidate();
  };

  const trashItem = (file?: FileInterface | null, folder?: FolderInterface | null) =>
    mutations.trash(asItems(file, folder));

  const deleteItem = (file?: FileInterface | null, folder?: FolderInterface | null) =>
    mutations.deleteForever(asItems(file, folder));

  const restoreItem = (file?: FileInterface | null, folder?: FolderInterface | null) =>
    mutations.restore(asItems(file, folder));

  const openMoveItemModal = (
    file?: FileInterface | null,
    folder?: FolderInterface | null
  ) => {
    if (file) {
      dispatch(setMoveModal({ type: "file", file, folder: null }));
    } else if (folder) {
      dispatch(setMoveModal({ type: "folder", file: null, folder }));
    }
  };

  const openShareItemModal = (file?: FileInterface | null) => {
    if (file) dispatch(setShareModal(file));
  };

  const downloadItem = (
    file?: FileInterface | null,
    folder?: FolderInterface | null
  ) => {
    if (file) downloadFileAPI(file._id);
    if (folder) downloadZIPAPI([folder._id], []);
  };

  return {
    renameItem,
    trashItem,
    deleteItem,
    restoreItem,
    openMoveItemModal,
    openShareItemModal,
    downloadItem,
  };
};
