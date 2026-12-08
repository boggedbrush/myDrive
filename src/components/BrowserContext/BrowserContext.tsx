/**
 * BrowserContext - selection, keyboard, open and drag-to-move behaviour for the
 * file browser (Dataform and its items), modelled on Drive's web file list.
 *
 * Selection lives in the existing redux `selected` slice: every selection is a
 * multi-select map (so the selection toolbar shows "N selected"), and the
 * details panel (`mainSection`) follows the focused item only while it is
 * open. Item order for ranges and arrow keys is read from the DOM
 * (`[data-browser-item]` inside the root), so collapsed sections, filters and
 * date groups are respected automatically.
 */
import {
  createContext,
  ReactNode,
  RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useStore } from "react-redux";
import { useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { RootState } from "../../store/configureStore";
import {
  addNavigationMap,
  resetMultiSelect,
  setMainSelect,
  setMultiSelectMode,
  setPopupSelect,
} from "../../reducers/selected";
import { FileInterface } from "../../types/file";
import { FolderInterface } from "../../types/folders";
import { useActions } from "../../hooks/actions";
import { useUtils } from "../../hooks/utils";
import {
  deleteMultiAPI,
  moveMultiAPI,
  restoreMultiAPI,
  trashMultiAPI,
} from "../../api/filesAPI";
import { deleteItemsPopup } from "../../popups/file";
import { showSnackbar } from "../ui";

export interface BrowserItem {
  id: string;
  kind: "folder" | "file";
  /** Home "Suggested files" item (selection type "quick-item"). */
  quick?: boolean;
  name: string;
  file: FileInterface | null;
  folder: FolderInterface | null;
}

export type BrowserTypeFilter = "all" | "folders" | "files";

export const folderToItem = (folder: FolderInterface): BrowserItem => ({
  id: folder._id,
  kind: "folder",
  name: folder.name,
  folder,
  file: null,
});

export const fileToItem = (file: FileInterface, quick = false): BrowserItem => ({
  id: file._id,
  kind: "file",
  quick,
  name: file.filename,
  file,
  folder: null,
});

const toSelection = (item: BrowserItem) => ({
  type: (item.kind === "folder"
    ? "folder"
    : item.quick
    ? "quick-item"
    : "file") as "folder" | "quick-item" | "file",
  id: item.id,
  file: item.file,
  folder: item.folder,
});

const EMPTY_MAIN = { type: "" as const, id: "", file: null, folder: null };
export const DRAG_MIME = "application/x-mydrive-items";

const itemParent = (item: BrowserItem) =>
  item.folder ? item.folder.parent : item.file?.metadata.parent || "/";

interface BrowserContextValue {
  rootRef: RefObject<HTMLDivElement | null>;
  focusedId: string | null;
  dropTargetId: string | null;
  draggingIds: string[];
  typeFilter: BrowserTypeFilter;
  setTypeFilter: (filter: BrowserTypeFilter) => void;
  getItem: (id: string) => BrowserItem | undefined;
  onItemPointerDown: (e: React.PointerEvent) => void;
  onItemClick: (e: React.MouseEvent, id: string) => void;
  onItemDoubleClick: (e: React.MouseEvent, id: string) => void;
  onItemFocus: (id: string) => void;
  /** Call before opening an item's context menu (right click / more button). */
  prepareContextMenu: (id: string) => void;
  openItem: (id: string) => void;
  setSelection: (ids: string[], focusId?: string) => void;
  clearSelection: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onBackgroundClick: (e: React.MouseEvent) => void;
  onContainerFocus: (e: React.FocusEvent) => void;
  toggleDetails: (currentFolder?: FolderInterface | null) => void;
  /** Drag source props for an item. */
  dragSourceProps: (id: string) => {
    draggable: boolean;
    onDragStart: (e: React.DragEvent) => void;
    onDragEnd: (e: React.DragEvent) => void;
  };
  /** Drop target props for a folder (id "/" = My Drive root). */
  dropTargetProps: (
    folderId: string,
    folderName: string
  ) => {
    onDragOver: (e: React.DragEvent) => void;
    onDragEnter: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
  };
  actions: ReturnType<typeof useActions>;
}

const BrowserContext = createContext<BrowserContextValue | null>(null);

export const useBrowser = () => {
  const ctx = useContext(BrowserContext);
  if (!ctx) throw new Error("useBrowser must be used inside BrowserProvider");
  return ctx;
};

/** Selection state of one item, read straight from redux (cheap re-renders). */
export const useItemSelected = (id: string) =>
  useAppSelector((state) => !!state.selected.multiSelectMap[id]);

const isTypingTarget = (el: HTMLElement | null) =>
  !!el?.closest(
    "input, textarea, select, [contenteditable='true'], [role='menu'], [role='dialog']"
  );

export const BrowserProvider = ({
  items,
  scrollDivRef,
  children,
}: {
  items: Map<string, BrowserItem>;
  scrollDivRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { isTrash } = useUtils();
  const actions = useActions({});
  const singleClickFolders = useAppSelector(
    (state) => state.general.singleClickFolders
  );

  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<BrowserTypeFilter>("all");
  const anchorRef = useRef<string | null>(null);
  const pointerTypeRef = useRef<string>("mouse");
  const lastMenuAt = useRef(0);
  const draggingRef = useRef<string[]>([]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const getItem = useCallback((id: string) => itemsRef.current.get(id), []);

  // Reset local state when the route changes.
  const pathRef = useRef(location.pathname);
  if (pathRef.current !== location.pathname) {
    pathRef.current = location.pathname;
    anchorRef.current = null;
    if (focusedId !== null) setFocusedId(null);
    if (typeFilter !== "all") setTypeFilter("all");
  }

  // Selection belongs to the page it was made on.
  useEffect(() => {
    if (store.getState().selected.multiSelectMode) dispatch(resetMultiSelect());
  }, [location.pathname, dispatch, store]);

  const elements = useCallback(
    () =>
      Array.from(
        rootRef.current?.querySelectorAll<HTMLElement>("[data-browser-item]") ||
          []
      ),
    []
  );

  const domIds = useCallback(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const el of elements()) {
      const id = el.dataset.browserItem!;
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }, [elements]);

  const elementFor = useCallback(
    (id: string) =>
      rootRef.current?.querySelector<HTMLElement>(
        `[data-browser-item="${CSS.escape(id)}"]`
      ) || null,
    []
  );

  const selectedIds = useCallback(
    () => Object.keys(store.getState().selected.multiSelectMap),
    [store]
  );

  const setSelection = useCallback(
    (ids: string[], focusId?: string) => {
      const state = store.getState().selected;
      const detailsOpen = state.mainSection.id !== "";
      const selection = ids
        .map((id) => itemsRef.current.get(id))
        .filter((item): item is BrowserItem => !!item);
      // setMultiSelectMode folds the details item into the map, so clear it first.
      if (detailsOpen) dispatch(setMainSelect(EMPTY_MAIN));
      dispatch(resetMultiSelect());
      if (selection.length) dispatch(setMultiSelectMode(selection.map(toSelection)));
      if (detailsOpen) {
        const focusItem =
          (focusId && itemsRef.current.get(focusId)) ||
          selection[selection.length - 1] ||
          (state.mainSection.id ? state.mainSection : null);
        if (focusItem && "kind" in focusItem) {
          dispatch(setMainSelect(toSelection(focusItem)));
        } else if (focusItem) {
          dispatch(setMainSelect(focusItem));
        }
      }
    },
    [dispatch, store]
  );

  const clearSelection = useCallback(() => {
    if (store.getState().selected.multiSelectMode) dispatch(resetMultiSelect());
  }, [dispatch, store]);

  const focusItem = useCallback(
    (id: string | null) => {
      setFocusedId(id);
      if (!id) return;
      const el = elementFor(id);
      if (el) {
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: "nearest" });
      }
    },
    [elementFor]
  );

  const openItem = useCallback(
    (id: string) => {
      const item = itemsRef.current.get(id);
      if (!item) return;
      if (item.folder) {
        dispatch(
          addNavigationMap({
            url: window.location.pathname,
            scrollTop: scrollDivRef.current?.scrollTop || 0,
          })
        );
        navigate(
          isTrash ? `/folder-trash/${item.folder._id}` : `/folder/${item.folder._id}`
        );
      } else if (item.file) {
        dispatch(
          setPopupSelect({ type: item.quick ? "quick-item" : "file", file: item.file })
        );
      }
    },
    [dispatch, isTrash, navigate, scrollDivRef]
  );

  const rangeIds = useCallback(
    (fromId: string, toId: string) => {
      const ids = domIds();
      const a = ids.indexOf(fromId);
      const b = ids.indexOf(toId);
      if (a === -1 || b === -1) return [toId];
      return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
    },
    [domIds]
  );

  const onItemPointerDown = useCallback((e: React.PointerEvent) => {
    pointerTypeRef.current = e.pointerType || "mouse";
  }, []);

  const onItemClick = useCallback(
    (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      if (Date.now() - lastMenuAt.current < 700) return;
      const item = itemsRef.current.get(id);
      if (!item) return;
      const multiKey = e.metaKey || e.ctrlKey;
      const current = selectedIds();
      const touch = pointerTypeRef.current === "touch";

      if (e.shiftKey && anchorRef.current) {
        const range = rangeIds(anchorRef.current, id);
        setSelection(
          multiKey ? Array.from(new Set([...current, ...range])) : range,
          id
        );
        setFocusedId(id);
        return;
      }
      if (multiKey || (touch && current.length > 0)) {
        const next = current.includes(id)
          ? current.filter((x) => x !== id)
          : [...current, id];
        setSelection(next, id);
        anchorRef.current = id;
        setFocusedId(id);
        return;
      }
      if (touch || (item.folder && singleClickFolders)) {
        openItem(id);
        return;
      }
      setSelection([id], id);
      anchorRef.current = id;
      setFocusedId(id);
    },
    [openItem, rangeIds, selectedIds, setSelection, singleClickFolders]
  );

  const onItemDoubleClick = useCallback(
    (e: React.MouseEvent, id: string) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (pointerTypeRef.current === "touch") return;
      const item = itemsRef.current.get(id);
      if (item?.folder && singleClickFolders) return;
      openItem(id);
    },
    [openItem, singleClickFolders]
  );

  const onItemFocus = useCallback((id: string) => setFocusedId(id), []);

  const prepareContextMenu = useCallback(
    (id: string) => {
      lastMenuAt.current = Date.now();
      if (!selectedIds().includes(id)) {
        setSelection([id], id);
        anchorRef.current = id;
      }
      setFocusedId(id);
    },
    [selectedIds, setSelection]
  );

  const invalidate = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["files"] });
    queryClient.invalidateQueries({ queryKey: ["folders"] });
    queryClient.invalidateQueries({ queryKey: ["folder"] });
    queryClient.invalidateQueries({ queryKey: ["quickFiles"] });
    queryClient.invalidateQueries({ queryKey: ["storageUsage"] });
    queryClient.invalidateQueries({ queryKey: ["move-folder-list"] });
  }, [queryClient]);

  const describe = (list: BrowserItem[]) =>
    list.length === 1 ? `"${list[0].name}"` : `${list.length} items`;

  const trashSelection = useCallback(async () => {
    const list = selectedIds()
      .map((id) => itemsRef.current.get(id))
      .filter((item): item is BrowserItem => !!item);
    if (!list.length) return;
    const payload = list.map(toSelection);
    try {
      if (isTrash) {
        const ok = await deleteItemsPopup();
        if (!ok) return;
        await deleteMultiAPI(payload);
        clearSelection();
        invalidate();
        showSnackbar(`${describe(list)} deleted forever`);
      } else {
        await trashMultiAPI(payload);
        clearSelection();
        invalidate();
        showSnackbar(`${describe(list)} moved to trash`, {
          action: {
            label: "Undo",
            onClick: async () => {
              try {
                await restoreMultiAPI(payload);
                invalidate();
              } catch (err) {
                console.log("Error restoring items", err);
                showSnackbar("Couldn't restore the items");
              }
            },
          },
        });
      }
    } catch (err) {
      console.log("Error trashing items", err);
      showSnackbar(isTrash ? "Couldn't delete the items" : "Couldn't move to trash");
    }
  }, [clearSelection, invalidate, isTrash, selectedIds]);

  const moveItems = useCallback(
    async (ids: string[], parentId: string, parentName: string) => {
      const list = ids
        .map((id) => itemsRef.current.get(id))
        .filter((item): item is BrowserItem => !!item)
        .filter((item) => item.id !== parentId && itemParent(item) !== parentId);
      if (!list.length) return;
      try {
        await moveMultiAPI(list.map(toSelection), parentId);
        clearSelection();
        invalidate();
        showSnackbar(`Moved ${describe(list)} to ${parentName}`, {
          action: {
            label: "Undo",
            onClick: async () => {
              const byParent = new Map<string, BrowserItem[]>();
              for (const item of list) {
                const p = itemParent(item);
                byParent.set(p, [...(byParent.get(p) || []), item]);
              }
              try {
                for (const [p, group] of byParent) {
                  await moveMultiAPI(group.map(toSelection), p);
                }
                invalidate();
              } catch (err) {
                console.log("Error undoing move", err);
                showSnackbar("Couldn't undo the move");
              }
            },
          },
        });
      } catch (err) {
        console.log("Error moving items", err);
        showSnackbar("Couldn't move the items");
      }
    },
    [clearSelection, invalidate]
  );

  const nearestVertical = useCallback(
    (fromId: string, dir: 1 | -1) => {
      const from = elementFor(fromId);
      if (!from) return null;
      const r = from.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const candidates = elements()
        .map((el) => ({ el, rect: el.getBoundingClientRect() }))
        .filter(({ rect }) =>
          dir === 1 ? rect.top >= r.bottom - 2 : rect.bottom <= r.top + 2
        );
      if (!candidates.length) return null;
      const edge =
        dir === 1
          ? Math.min(...candidates.map((c) => c.rect.top))
          : Math.max(...candidates.map((c) => c.rect.bottom));
      const row = candidates.filter(({ rect }) =>
        dir === 1 ? Math.abs(rect.top - edge) < 6 : Math.abs(rect.bottom - edge) < 6
      );
      row.sort(
        (a, b) =>
          Math.abs(a.rect.left + a.rect.width / 2 - cx) -
          Math.abs(b.rect.left + b.rect.width / 2 - cx)
      );
      return row[0]?.el.dataset.browserItem || null;
    },
    [elementFor, elements]
  );

  const focusedRef = useRef(focusedId);
  focusedRef.current = focusedId;

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (isTypingTarget(target)) return;
      const ids = domIds();
      if (!ids.length) return;
      const mod = e.ctrlKey || e.metaKey;
      const selected = selectedIds();
      const current =
        focusedRef.current && ids.includes(focusedRef.current)
          ? focusedRef.current
          : selected.find((id) => ids.includes(id)) || null;

      const moveTo = (next: string | null) => {
        if (!next) return;
        e.preventDefault();
        if (e.shiftKey) {
          if (!anchorRef.current) anchorRef.current = current || next;
          setSelection(rangeIds(anchorRef.current, next), next);
        } else if (!mod) {
          setSelection([next], next);
          anchorRef.current = next;
        }
        focusItem(next);
      };

      switch (e.key) {
        case "ArrowDown":
        case "ArrowUp": {
          const dir = e.key === "ArrowDown" ? 1 : -1;
          if (!current) return moveTo(dir === 1 ? ids[0] : ids[ids.length - 1]);
          const next = nearestVertical(current, dir);
          if (next) moveTo(next);
          else e.preventDefault();
          return;
        }
        case "ArrowLeft":
        case "ArrowRight": {
          if (!current) return moveTo(ids[0]);
          const el = elementFor(current);
          if (el?.dataset.browserLayout !== "grid") return;
          const index = ids.indexOf(current) + (e.key === "ArrowRight" ? 1 : -1);
          if (index >= 0 && index < ids.length) moveTo(ids[index]);
          return;
        }
        case "Home":
          return moveTo(ids[0]);
        case "End":
          return moveTo(ids[ids.length - 1]);
        case "Enter": {
          if (!current) return;
          e.preventDefault();
          openItem(current);
          return;
        }
        case "Delete":
        case "Backspace": {
          if (!selected.length) return;
          e.preventDefault();
          trashSelection();
          return;
        }
        case "Escape": {
          if (!selected.length) return;
          e.preventDefault();
          clearSelection();
          return;
        }
        case "F2":
        case "n":
        case "N": {
          if (mod || e.altKey || isTrash) return;
          const id = selected.length === 1 ? selected[0] : null;
          const item = id ? itemsRef.current.get(id) : null;
          if (!item) return;
          e.preventDefault();
          actions.renameItem(item.file, item.folder);
          return;
        }
        case "a":
        case "A": {
          if (!mod) return;
          e.preventDefault();
          setSelection(ids, current || ids[0]);
          return;
        }
        default:
          return;
      }
    },
    [
      actions,
      clearSelection,
      domIds,
      elementFor,
      focusItem,
      isTrash,
      nearestVertical,
      openItem,
      rangeIds,
      selectedIds,
      setSelection,
      trashSelection,
    ]
  );

  /** Keyboard entry into the list: focus the last focused / selected / first item. */
  const onContainerFocus = useCallback(
    (e: React.FocusEvent) => {
      if (e.target !== e.currentTarget) return;
      // Only keyboard focus (Tab) moves into the items, not a background click.
      if (!(e.currentTarget as HTMLElement).matches(":focus-visible")) return;
      const from = e.relatedTarget as Node | null;
      if (from && (e.currentTarget as Node).contains(from)) return;
      const ids = domIds();
      if (!ids.length) return;
      const selected = selectedIds();
      const target =
        (focusedRef.current && ids.includes(focusedRef.current) && focusedRef.current) ||
        selected.find((id) => ids.includes(id)) ||
        ids[0];
      focusItem(target);
    },
    [domIds, focusItem, selectedIds]
  );

  const onBackgroundClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-browser-item], button, a, [role='menu'], input")) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      clearSelection();
      setFocusedId(null);
    },
    [clearSelection]
  );

  const toggleDetails = useCallback(
    (currentFolder?: FolderInterface | null) => {
      const state = store.getState().selected;
      if (state.mainSection.id) {
        dispatch(setMainSelect(EMPTY_MAIN));
        return;
      }
      const selected = Object.keys(state.multiSelectMap);
      const id =
        focusedRef.current && selected.includes(focusedRef.current)
          ? focusedRef.current
          : selected[selected.length - 1];
      const item = id ? itemsRef.current.get(id) : undefined;
      if (item) {
        dispatch(setMainSelect(toSelection(item)));
      } else if (currentFolder) {
        dispatch(
          setMainSelect({
            type: "folder",
            id: currentFolder._id,
            folder: currentFolder,
            file: null,
          })
        );
      }
    },
    [dispatch, store]
  );

  const dragSourceProps = useCallback(
    (id: string) => ({
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        const selected = selectedIds();
        let ids = selected;
        if (!selected.includes(id)) {
          setSelection([id], id);
          anchorRef.current = id;
          ids = [id];
        }
        draggingRef.current = ids;
        setDraggingIds(ids);
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData(DRAG_MIME, JSON.stringify(ids));
        e.dataTransfer.setData("text/plain", "");
        const item = itemsRef.current.get(id);
        const ghost = document.createElement("div");
        ghost.className = "browser-drag-ghost";
        const label = document.createElement("span");
        label.textContent = ids.length > 1 ? `${ids.length} items` : item?.name || "1 item";
        ghost.appendChild(label);
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 20, 20);
        window.setTimeout(() => ghost.remove(), 0);
      },
      onDragEnd: () => {
        draggingRef.current = [];
        setDraggingIds([]);
        setDropTargetId(null);
      },
    }),
    [selectedIds, setSelection]
  );

  const isInternalDrag = (e: React.DragEvent) =>
    Array.from(e.dataTransfer.types).includes(DRAG_MIME);

  const dropTargetProps = useCallback(
    (folderId: string, folderName: string) => {
      const accepts = (e: React.DragEvent) =>
        isInternalDrag(e) && !draggingRef.current.includes(folderId);
      return {
        onDragEnter: (e: React.DragEvent) => {
          if (!accepts(e)) return;
          e.preventDefault();
          setDropTargetId(folderId);
        },
        onDragOver: (e: React.DragEvent) => {
          if (!accepts(e)) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          setDropTargetId((prev) => (prev === folderId ? prev : folderId));
        },
        onDragLeave: (e: React.DragEvent) => {
          const related = e.relatedTarget as Node | null;
          if (related && (e.currentTarget as Node).contains(related)) return;
          setDropTargetId((prev) => (prev === folderId ? null : prev));
        },
        onDrop: (e: React.DragEvent) => {
          if (!accepts(e)) return;
          e.preventDefault();
          e.stopPropagation();
          let ids: string[] = draggingRef.current;
          try {
            ids = JSON.parse(e.dataTransfer.getData(DRAG_MIME)) || ids;
          } catch {
            /* use the ref */
          }
          setDropTargetId(null);
          setDraggingIds([]);
          draggingRef.current = [];
          moveItems(ids, folderId, folderName);
        },
      };
    },
    [moveItems]
  );

  const value = useMemo<BrowserContextValue>(
    () => ({
      rootRef,
      focusedId,
      dropTargetId,
      draggingIds,
      typeFilter,
      setTypeFilter,
      getItem,
      onItemPointerDown,
      onItemClick,
      onItemDoubleClick,
      onItemFocus,
      prepareContextMenu,
      openItem,
      setSelection,
      clearSelection,
      onKeyDown,
      onBackgroundClick,
      onContainerFocus,
      toggleDetails,
      dragSourceProps,
      dropTargetProps,
      actions,
    }),
    [
      focusedId,
      dropTargetId,
      draggingIds,
      typeFilter,
      getItem,
      onItemPointerDown,
      onItemClick,
      onItemDoubleClick,
      onItemFocus,
      prepareContextMenu,
      openItem,
      setSelection,
      clearSelection,
      onKeyDown,
      onBackgroundClick,
      onContainerFocus,
      toggleDetails,
      dragSourceProps,
      dropTargetProps,
      actions,
    ]
  );

  return <BrowserContext.Provider value={value}>{children}</BrowserContext.Provider>;
};
