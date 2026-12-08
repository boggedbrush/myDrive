/**
 * Every trash / restore / delete-forever / move in the app goes through here,
 * so each path (keyboard, context menu, selection toolbar, viewer, drag and
 * drop, move dialog) shows the same snackbar with a working Undo and leaves
 * every cached list up to date.
 *
 * The backend moves an item to the root of My Drive when it is trashed (and
 * restore leaves it there), so Undo of a trash restores the items and then
 * moves each one back into the folder it came from.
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
import { deleteFolderPopup } from "../popups/folder";
import { deleteFilePopup } from "../popups/file";
import { resetMultiSelect, SelectionItem } from "../reducers/selected";
import { showSnackbar } from "../components/ui";
import { useAppDispatch } from "./store";
import { FileInterface } from "../types/file";
import { FolderInterface } from "../types/folders";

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

/** Put items back into the folders they were in (they are at the root now). */
const moveBack = async (items: SelectionItem[]) => {
  for (const [parent, group] of groupByParent(items)) {
    if (parent === "/") continue;
    await moveMultiAPI(payload(group), parent);
  }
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
        showSnackbar("Couldn’t move to trash. Try again.");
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
              await moveBack(items);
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
      try {
        await restoreMultiAPI(payload(items));
      } catch (e) {
        console.log("Error restoring", e);
        showSnackbar("Couldn’t restore. Try again.");
        invalidate();
        return false;
      }
      clearSelection();
      invalidate();
      showSnackbar(`${describe(items)} restored`, {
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
        showSnackbar("Couldn’t delete. Try again.");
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
        showSnackbar("Couldn’t move. Try again.");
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

  return { trash, restore, deleteForever, move, invalidate };
};
