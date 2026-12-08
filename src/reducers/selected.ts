/**
 * Selection, details panel and modal state for the file browser and media
 * gallery.
 *
 * Selection model (shared by every surface):
 * - `multiSelectMap` is THE selection. One click selects one item, Ctrl/Cmd or
 *   Shift add to it. `multiSelectCount` and `multiSelectMode` are kept in step
 *   with the map by every reducer (count = number of keys, mode = count > 0).
 * - `mainSection` is the primary item of the selection (the focused / most
 *   recently selected one). It is empty when nothing is selected. Single-item
 *   actions (rename, share) and the details panel use it.
 * - `detailsOpen` says whether the details panel is open. It is independent
 *   of the selection: the panel stays open while the selection changes and
 *   shows the current folder when nothing is selected.
 */
import { FileInterface } from "../types/file";
import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import { FolderInterface } from "../types/folders";

export interface SelectionItem {
  type: "" | "quick-item" | "file" | "folder";
  id: string;
  file: FileInterface | null;
  folder: FolderInterface | null;
}

type MoveStateType = {
  type: "" | "file" | "folder" | "multi-select";
  file: FileInterface | null;
  folder: FolderInterface | null;
};

export interface SelectedStateType {
  mainSection: SelectionItem;
  detailsOpen: boolean;
  popupModal: {
    type: "" | "quick-item" | "file";
    file: FileInterface | null;
  };
  multiSelectMode: boolean;
  multiSelectMap: {
    [key: string]: SelectionItem;
  };
  multiSelectCount: number;
  shareModal: {
    file: FileInterface | null;
  };
  moveModal: MoveStateType;
  navigationMap: {
    [key: string]: {
      url: string;
      scrollTop: number;
    };
  };
}

export const EMPTY_SELECTION_ITEM: SelectionItem = {
  type: "",
  id: "",
  file: null,
  folder: null,
};

const initialState: SelectedStateType = {
  mainSection: EMPTY_SELECTION_ITEM,
  detailsOpen: false,
  popupModal: {
    type: "",
    file: null,
  },
  multiSelectMode: false,
  multiSelectMap: {},
  multiSelectCount: 0,
  shareModal: {
    file: null,
  },
  moveModal: {
    type: "",
    file: null,
    folder: null,
  },
  navigationMap: {},
};

const syncCounts = (state: SelectedStateType) => {
  const ids = Object.keys(state.multiSelectMap);
  state.multiSelectCount = ids.length;
  state.multiSelectMode = ids.length > 0;
  if (!ids.length) {
    state.mainSection = EMPTY_SELECTION_ITEM;
  } else if (!state.multiSelectMap[state.mainSection.id]) {
    state.mainSection = state.multiSelectMap[ids[ids.length - 1]];
  }
};

const selectedSlice = createSlice({
  name: "selected",
  initialState,
  reducers: {
    /** Replace the selection. `focusId` becomes the primary item (default: last). */
    setSelection: (
      state,
      action: PayloadAction<{ items: SelectionItem[]; focusId?: string }>
    ) => {
      const { items, focusId } = action.payload;
      state.multiSelectMap = {};
      for (const item of items) {
        if (item.id) state.multiSelectMap[item.id] = item;
      }
      const focus =
        (focusId && state.multiSelectMap[focusId]) || items[items.length - 1];
      state.mainSection = focus || EMPTY_SELECTION_ITEM;
      syncCounts(state);
    },
    /** Select exactly one item (or clear with an empty item). */
    setMainSelect: (state, action: PayloadAction<SelectionItem>) => {
      state.multiSelectMap = {};
      if (action.payload.id) {
        state.multiSelectMap[action.payload.id] = action.payload;
      }
      state.mainSection = action.payload.id
        ? action.payload
        : EMPTY_SELECTION_ITEM;
      syncCounts(state);
    },
    /** Toggle items in and out of the selection. */
    setMultiSelectMode: (state, action: PayloadAction<SelectionItem[]>) => {
      for (const item of action.payload) {
        if (state.multiSelectMap[item.id]) {
          delete state.multiSelectMap[item.id];
        } else {
          state.multiSelectMap[item.id] = item;
          state.mainSection = item;
        }
      }
      syncCounts(state);
    },
    /** Clear the selection (the details panel keeps its open state). */
    resetMultiSelect: (state) => {
      state.multiSelectMap = {};
      syncCounts(state);
    },
    /** Clear the selection and close every modal; keeps panel state and scroll positions. */
    resetSelected: (state) => {
      state.multiSelectMap = {};
      syncCounts(state);
      state.popupModal = initialState.popupModal;
      state.shareModal = initialState.shareModal;
      state.moveModal = initialState.moveModal;
    },
    setDetailsOpen: (state, action: PayloadAction<boolean>) => {
      state.detailsOpen = action.payload;
    },
    toggleDetailsOpen: (state) => {
      state.detailsOpen = !state.detailsOpen;
    },
    /** Swap in a fresh copy of an item (after share / rename) wherever it is held. */
    updateSelectedItem: (
      state,
      action: PayloadAction<{ file?: FileInterface; folder?: FolderInterface }>
    ) => {
      const { file, folder } = action.payload;
      const id = file?._id || folder?._id;
      if (!id) return;
      const patch = (item: SelectionItem) =>
        item.id === id
          ? { ...item, file: file || item.file, folder: folder || item.folder }
          : item;
      if (state.multiSelectMap[id]) {
        state.multiSelectMap[id] = patch(state.multiSelectMap[id]);
      }
      state.mainSection = patch(state.mainSection);
      if (file && state.popupModal.file?._id === id) state.popupModal.file = file;
      if (file && state.shareModal.file?._id === id) state.shareModal.file = file;
    },
    setPopupSelect: (
      state,
      action: PayloadAction<{
        type: "quick-item" | "file";
        file: FileInterface;
      }>
    ) => {
      state.popupModal = {
        type: action.payload.type,
        file: action.payload.file,
      };
    },
    resetPopupSelect: (state) => {
      state.popupModal = {
        type: "",
        file: null,
      };
    },
    setShareModal: (state, action: PayloadAction<FileInterface>) => {
      state.shareModal = {
        file: action.payload,
      };
    },
    resetShareModal: (state) => {
      state.shareModal = {
        file: null,
      };
    },
    setMoveModal: (state, action: PayloadAction<MoveStateType>) => {
      state.moveModal = action.payload;
    },
    resetMoveModal: (state) => {
      state.moveModal = {
        type: "",
        file: null,
        folder: null,
      };
    },
    addNavigationMap: (
      state,
      action: PayloadAction<{
        url: string;
        scrollTop: number;
      }>
    ) => {
      state.navigationMap[action.payload.url] = {
        url: action.payload.url,
        scrollTop: action.payload.scrollTop,
      };
    },
    removeNavigationMap: (state, action: PayloadAction<string>) => {
      delete state.navigationMap[action.payload];
    },
  },
});

export const {
  setSelection,
  setMainSelect,
  resetSelected,
  setMultiSelectMode,
  resetMultiSelect,
  setDetailsOpen,
  toggleDetailsOpen,
  updateSelectedItem,
  setPopupSelect,
  resetPopupSelect,
  setShareModal,
  resetShareModal,
  setMoveModal,
  resetMoveModal,
  addNavigationMap,
  removeNavigationMap,
} = selectedSlice.actions;

export default selectedSlice.reducer;
