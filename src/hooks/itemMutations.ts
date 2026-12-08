/**
 * Every trash / restore / delete-forever / move in the app goes through here,
 * so each path (keyboard, context menu, selection toolbar, viewer, drag and
 * drop, move dialog) shows the same snackbar with a working Undo and leaves
 * every cached list up to date.
 *
 * Trashed items keep their place in the tree, and restore puts each one back
 * where it was trashed from (or in My Drive when that folder is gone or in
 * the trash itself), so Undo of a trash is a plain restore.
 */
import { useCallback } from "react";
import { QueryClient, useQueryClient } from "@tanstack/react-query";
import {
  deleteMultiAPI,
  moveMultiAPI,
  restoreMultiAPI,
  trashMultiAPI,
} from "../api/filesAPI";
import { deleteItemsPopup } from "../popups/file";
import { deleteFolderPopup, emptyTrashPopup } from "../popups/folder";
import { emptyTrashAPI } from "../api/foldersAPI";
import { deleteFilePopup } from "../popups/file";
import { resetMultiSelect, SelectionItem } from "../reducers/selected";
import { showSnackbar } from "../components/ui";
import { useAppDispatch } from "./store";
import { FileInterface } from "../types/file";
import { FolderInterface } from "../types/folders";
import { apiErrorMessage } from "../utils/apiError";

/** Every query that lists or describes files and folders. */
const DRIVE_QUERY_KEYS = [
  "files",
  "folders",
  "folder",
  "quickFiles",
  "storageUsage",
  "move-folder-list",
  "search",
];

export const invalidateDriveQueries = (queryClient: QueryClient) =>
  Promise.all(
    DRIVE_QUERY_KEYS.map((key) =>
      queryClient.invalidateQueries({ queryKey: [key] })
    )
  );

export const useInvalidateDrive = () => {
  const queryClient = useQueryClient();
  return useCallback(() => invalidateDriveQueries(queryClient), [queryClient]);
};

export const toSelectionItem = (
  file?: FileInterface | null,
  folder?: FolderInterface | null,
  quick = false
): SelectionItem | null => {
  if (folder) return { type: "folder", id: folder._id, file: null, folder };
  if (file)
    return { type: quick ? "quick-item" : "file", id: file._id, file, folder: null };
  return null;
};

const parentOf = (item: SelectionItem) =>
  item.folder ? item.folder.parent || "/" : item.file?.metadata.parent || "/";

const nameOf = (item: SelectionItem) =>
  item.folder?.name || item.file?.filename || "item";

const describe = (items: SelectionItem[]) =>
  items.length === 1 ? `“${nameOf(items[0])}”` : `${items.length} items`;

/** Strip the payload down to what the multi endpoints read. */
const payload = (items: SelectionItem[]) =>
  items.map((item) => ({
    type: item.type || (item.folder ? "folder" : "file"),
    id: item.id,
    file: item.file,
    folder: item.folder,
  }));

const groupByParent = (items: SelectionItem[]) => {
  const groups = new Map<string, SelectionItem[]>();
  for (const item of items) {
    const parent = parentOf(item);
    groups.set(parent, [...(groups.get(parent) || []), item]);
  }
  return groups;
};

/** Where restore-multi reports each item went back to. */
type RestoredItem = { id: string; parent: string; parentName: string | null };

/** "restored to “Photos”", or "restored" when they went to different places. */
const restoredTo = (restored: RestoredItem[] | undefined) => {
  if (!restored?.length) return "restored";
  const parents = new Set(restored.map((item) => item.parent));
  if (parents.size > 1) return "restored to their original folders";
  const { parent, parentName } = restored[0];
  return parent === "/" || !parentName
    ? "restored to My Drive"
    : `restored to “${parentName}”`;
};

export const useItemMutations = () => {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  const invalidate = useCallback(
    () => invalidateDriveQueries(queryClient),
    [queryClient]
  );

  const clearSelection = useCallback(
    () => dispatch(resetMultiSelect()),
    [dispatch]
  );

  const trash = useCallback(
    async (items: SelectionItem[]) => {
      if (!items.length) return false;
      try {
        await trashMultiAPI(payload(items));
      } catch (e) {
        console.log("Error moving to trash", e);
        showSnackbar(apiErrorMessage(e, "Couldn’t move to trash. Try again."));
        invalidate();
        return false;
      }
      clearSelection();
      invalidate();
      showSnackbar(`${describe(items)} moved to trash`, {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await restoreMultiAPI(payload(items));
              showSnackbar("Action undone");
            } catch (e) {
              console.log("Error undoing trash", e);
              showSnackbar("Couldn’t undo. Restore the items from Trash.");
            }
            invalidate();
          },
        },
      });
      return true;
    },
    [clearSelection, invalidate]
  );

  const restore = useCallback(
    async (items: SelectionItem[]) => {
      if (!items.length) return false;
      let restored: RestoredItem[] | undefined;
      try {
        restored = (await restoreMultiAPI(payload(items)))?.items;
      } catch (e) {
        console.log("Error restoring", e);
        showSnackbar(apiErrorMessage(e, "Couldn’t restore. Try again."));
        invalidate();
        return false;
      }
      clearSelection();
      invalidate();
      showSnackbar(`${describe(items)} ${restoredTo(restored)}`, {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await trashMultiAPI(payload(items));
              showSnackbar("Action undone");
            } catch (e) {
              console.log("Error undoing restore", e);
              showSnackbar("Couldn’t undo.");
            }
            invalidate();
          },
        },
      });
      return true;
    },
    [clearSelection, invalidate]
  );

  /** Asks for confirmation first; this cannot be undone. */
  const deleteForever = useCallback(
    async (items: SelectionItem[]) => {
      if (!items.length) return false;
      const confirmed =
        items.length > 1
          ? await deleteItemsPopup()
          : items[0].folder
          ? await deleteFolderPopup()
          : await deleteFilePopup();
      if (!confirmed) return false;
      try {
        await deleteMultiAPI(payload(items));
      } catch (e) {
        console.log("Error deleting", e);
        showSnackbar(apiErrorMessage(e, "Couldn’t delete everything. Try again."));
        invalidate();
        return false;
      }
      clearSelection();
      invalidate();
      showSnackbar(`${describe(items)} deleted forever`);
      return true;
    },
    [clearSelection, invalidate]
  );

  /** Asks for confirmation, then deletes everything in the trash. */
  const emptyTrash = useCallback(async () => {
    if (!(await emptyTrashPopup())) return false;
    try {
      await emptyTrashAPI();
    } catch (e) {
      console.log("Error emptying trash", e);
      showSnackbar(apiErrorMessage(e, "Couldn’t empty the trash completely. Try again."));
      invalidate();
      return false;
    }
    clearSelection();
    invalidate();
    showSnackbar("Trash emptied");
    return true;
  }, [clearSelection, invalidate]);

  const move = useCallback(
    async (items: SelectionItem[], parentId: string, parentName: string) => {
      const list = items.filter(
        (item) => item.id !== parentId && parentOf(item) !== parentId
      );
      if (!list.length) return false;
      try {
        await moveMultiAPI(payload(list), parentId);
      } catch (e) {
        console.log("Error moving", e);
        showSnackbar(apiErrorMessage(e, "Couldn’t move. Try again."));
        invalidate();
        return false;
      }
      clearSelection();
      invalidate();
      showSnackbar(`Moved ${describe(list)} to “${parentName}”`, {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              for (const [parent, group] of groupByParent(list)) {
                await moveMultiAPI(payload(group), parent);
              }
              showSnackbar("Action undone");
            } catch (e) {
              console.log("Error undoing move", e);
              showSnackbar("Couldn’t undo the move.");
            }
            invalidate();
          },
        },
      });
      return true;
    },
    [clearSelection, invalidate]
  );

  return { trash, restore, deleteForever, emptyTrash, move, invalidate };
};
