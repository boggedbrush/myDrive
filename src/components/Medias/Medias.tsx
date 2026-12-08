import React, { memo, useEffect, useMemo } from "react";
import { useLocation } from "react-router";
import MediaItem from "../MediaItem/MediaItem";
import { useFiles } from "../../hooks/files";
import MultiSelectBar from "../MultiSelectBar/MultiSelectBar";
import { useInfiniteScroll } from "../../hooks/infiniteScroll";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import {
  MEDIA_SORT_STORAGE_KEY,
  setMediaFilter,
  setMediaSortBy,
} from "../../reducers/filter";
import { removeNavigationMap, resetMultiSelect } from "../../reducers/selected";
import { FileInterface } from "../../types/file";
import { Chip, CircularProgress, Icon, Skeleton } from "../ui";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "photos", label: "Photos" },
  { value: "videos", label: "Videos" },
] as const;

const SORT_LABELS: Record<string, string> = {
  date_desc: "Newest first",
  date_asc: "Oldest first",
  alp_asc: "Name A to Z",
  alp_desc: "Name Z to A",
};

const EMPTY_TEXT: Record<string, { title: string; text: string }> = {
  all: {
    title: "No photos or videos",
    text: "Photos and videos you upload will show up here.",
  },
  photos: {
    title: "No photos",
    text: "Photos you upload will show up here.",
  },
  videos: {
    title: "No videos",
    text: "Videos you upload will show up here.",
  },
};

// Grouped by month: dense enough for small libraries, still scannable for big ones.
const dayLabel = (iso: string, now: Date) => {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return "Unknown date";
  const sameMonth =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
  if (sameMonth) return "This month";
  return date.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
};

type Group = { key: string; label: string | null; files: FileInterface[] };

const Medias = memo(
  ({ scrollDivRef }: { scrollDivRef: React.RefObject<HTMLDivElement | null> }) => {
    const {
      data: files,
      fetchNextPage,
      hasNextPage,
      isFetchingNextPage,
      isLoading: isLoadingFiles,
    } = useFiles();
    const { sentinelRef, reachedIntersect } = useInfiniteScroll();
    const { pathname } = useLocation();
    const sortBy = useAppSelector((state) => state.filter.mediaSortBy);
    const mediaFilter = useAppSelector((state) => state.filter.mediaFilter);
    const navigationMap = useAppSelector(
      (state) => state.selected.navigationMap[pathname]
    );
    const selectionActive = useAppSelector(
      (state) => state.selected.multiSelectCount > 0
    );

    const dispatch = useAppDispatch();

    // Infinite scroll: keep fetching while the sentinel is visible.
    useEffect(() => {
      if (reachedIntersect && hasNextPage && !isFetchingNextPage && !isLoadingFiles) {
        fetchNextPage();
      }
    }, [reachedIntersect, hasNextPage, isFetchingNextPage, isLoadingFiles, fetchNextPage, files]);

    // Restore a saved scroll position once the first page is in.
    useEffect(() => {
      if (!isLoadingFiles && navigationMap) {
        scrollDivRef.current?.scrollTo(0, navigationMap.scrollTop);
        dispatch(removeNavigationMap(pathname));
      }
    }, [isLoadingFiles, navigationMap, pathname, dispatch, scrollDivRef]);

    const switchOrderSortBy = () => {
      let newSortBy = "";
      switch (sortBy) {
        case "date_asc": {
          newSortBy = "date_desc";
          break;
        }
        case "date_desc": {
          newSortBy = "date_asc";
          break;
        }
        case "alp_asc": {
          newSortBy = "alp_desc";
          break;
        }
        case "alp_desc": {
          newSortBy = "alp_asc";
          break;
        }
        default: {
          newSortBy = "date_desc";
          break;
        }
      }

      dispatch(setMediaSortBy(newSortBy));
      try {
        window.localStorage.setItem(MEDIA_SORT_STORAGE_KEY, newSortBy);
      } catch {
        // Not remembered when storage is unavailable.
      }
    };

    // Date headings only make sense when the list is ordered by date.
    const groupByDate = sortBy === "date_desc" || sortBy === "date_asc";
    const groups = useMemo<Group[]>(() => {
      const all = files?.pages.flat() ?? [];
      if (!groupByDate) return all.length ? [{ key: "all", label: null, files: all }] : [];
      const now = new Date();
      const result: Group[] = [];
      for (const file of all) {
        const label = dayLabel(file.uploadDate, now);
        const last = result[result.length - 1];
        if (last && last.label === label) last.files.push(file);
        else result.push({ key: `${label}-${file._id}`, label, files: [file] });
      }
      return result;
    }, [files, groupByDate]);

    const isEmpty = !isLoadingFiles && groups.length === 0;
    const empty = EMPTY_TEXT[mediaFilter] ?? EMPTY_TEXT.all;
    const sortLabel = SORT_LABELS[sortBy] ?? SORT_LABELS.date_desc;
    const sortDescending = sortBy === "date_desc" || sortBy === "alp_desc";

    return (
      <div
        className="drive-content media-page select-none"
        ref={scrollDivRef}
        onClick={(e) => {
          const target = e.target as HTMLElement;
          if (target.closest(".media-tile, button, [role='toolbar']")) return;
          if (selectionActive) dispatch(resetMultiSelect());
        }}
      >
        <div className="media-page__inner">
          <h1 className="media-page__title">Media</h1>

          <div className="media-page__toolbar">
            {selectionActive ? (
              <div className="media-page__selection">
                <MultiSelectBar />
              </div>
            ) : (
              <>
                <div
                  className="media-page__chips"
                  role="group"
                  aria-label="Filter media"
                >
                  {FILTERS.map((filter) => (
                    <Chip
                      key={filter.value}
                      label={filter.label}
                      selected={mediaFilter === filter.value}
                      onClick={() => dispatch(setMediaFilter(filter.value))}
                    />
                  ))}
                </div>
                <Chip
                  className="media-page__sort"
                  label={sortLabel}
                  icon={
                    <Icon
                      name={sortDescending ? "arrow-downward" : "arrow-upward"}
                      size={18}
                    />
                  }
                  aria-label={`Sort order: ${sortLabel}. Click to reverse.`}
                  onClick={switchOrderSortBy}
                />
              </>
            )}
          </div>

          {isLoadingFiles && (
            <div
              className="media-grid"
              aria-busy="true"
              aria-label="Loading media"
            >
              {Array.from({ length: 24 }).map((_, i) => (
                <Skeleton
                  key={i}
                  variant="rounded"
                  className="media-grid__skeleton"
                />
              ))}
            </div>
          )}

          {isEmpty && (
            <div className="media-empty" role="status">
              <div className="media-empty__art" aria-hidden="true">
                <Icon name="image" size={56} />
              </div>
              <h2 className="media-empty__title">{empty.title}</h2>
              <p className="media-empty__text">{empty.text}</p>
            </div>
          )}

          {!isLoadingFiles &&
            groups.map((group) => (
              <section className="media-group" key={group.key}>
                {group.label && (
                  <h2 className="media-group__heading">{group.label}</h2>
                )}
                <div className="media-grid">
                  {group.files.map((file) => (
                    <MediaItem file={file} key={file._id} />
                  ))}
                </div>
              </section>
            ))}

          {isFetchingNextPage && (
            <div className="media-page__more">
              <CircularProgress size={32} aria-label="Loading more" />
            </div>
          )}
          
          <div ref={sentinelRef} className="h-1"></div>
        </div>
      </div>
    );
  }
);

export default Medias;
