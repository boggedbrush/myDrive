import { createSlice, PayloadAction } from "@reduxjs/toolkit";

// The media gallery keeps its own sort order, separate from the file
// browser's (`sortBy`, which Settings and the list header persist under
// "sort-name" / "order-asc").
export const MEDIA_SORT_STORAGE_KEY = "media-sort-by";
export const MEDIA_SORT_OPTIONS = [
  "date_desc",
  "date_asc",
  "alp_asc",
  "alp_desc",
] as const;

const readStoredMediaSort = () => {
  try {
    const stored = window.localStorage.getItem(MEDIA_SORT_STORAGE_KEY);
    if (stored && (MEDIA_SORT_OPTIONS as readonly string[]).includes(stored)) {
      return stored;
    }
  } catch {
    // Storage can be unavailable (private mode); fall back to the default.
  }
  return "date_desc";
};

const initialState = {
  sortBy: "date_desc",
  mediaSortBy: readStoredMediaSort(),
  limit: 50,
  search: "",
  mediaFilter: "all",
};

const filterSlice = createSlice({
  name: "selected",
  initialState,
  reducers: {
    setSortBy: (state, action: PayloadAction<string>) => {
      state.sortBy = action.payload;
    },
    setMediaSortBy: (state, action: PayloadAction<string>) => {
      state.mediaSortBy = action.payload;
    },
    setMediaFilter: (state, action: PayloadAction<string>) => {
      state.mediaFilter = action.payload;
    },
  },
});

export const { setSortBy, setMediaSortBy, setMediaFilter } = filterSlice.actions;

export default filterSlice.reducer;
