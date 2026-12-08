/**
 * Dataform - the file browser inside the rounded content panel (Drive's web
 * file list): page header (title / breadcrumb, layout toggle, details
 * button), toolbar row (filter chips or the selection toolbar), then the
 * scrolling list / grid with its empty, loading and error states. Selection,
 * keyboard and drag-to-move behaviour live in BrowserContext.
 */
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import classNames from "classnames";
import { useLocation, useNavigate } from "react-router";
import QuickAccess from "../QuickAccess/QuickAccess";
import Folders from "../Folders/Folders";
import Files from "../Files/Files";
import StorageSummary from "../StorageSummary/StorageSummary";
import { useFiles, useQuickFiles, useUploader } from "../../hooks/files";
import { useInfiniteScroll } from "../../hooks/infiniteScroll";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { useUtils } from "../../hooks/utils";
import { useFolder, useFolders } from "../../hooks/folders";
import { removeNavigationMap } from "../../reducers/selected";
import { FolderInterface } from "../../types/folders";
import { Button, CircularProgress, Icon } from "../ui";
import { useItemMutations } from "../../hooks/itemMutations";
import {
  BrowserItem,
  BrowserProvider,
  DRAG_MIME,
  fileToItem,
  folderToItem,
  useBrowser,
} from "../BrowserContext/BrowserContext";
import BrowserHeader from "../BrowserHeader/BrowserHeader";
import BrowserToolbar from "../BrowserToolbar/BrowserToolbar";
import {
  BrowserDropOverlay,
  BrowserEmpty,
  BrowserError,
  BrowserNotFound,
  BrowserSkeleton,
  EmptyKind,
} from "../BrowserStates/BrowserStates";

type ScrollRef = React.RefObject<HTMLDivElement | null>;

const useRouteFlags = () => {
  const utils = useUtils();
  const { pathname } = useLocation();
  const isTrashFolder = pathname.includes("/folder-trash/");
  const isTrashSearch = pathname.includes("/search-trash/");
  return {
    ...utils,
    isFolderRoute: utils.isHomeFolder || isTrashFolder,
    isTrashFolder,
    isAnySearch: utils.isSearch || isTrashSearch,
    pathname,
  };
};

const BrowserFrame = ({ scrollDivRef }: { scrollDivRef: ScrollRef }) => {
  const route = useRouteFlags();
  const {
    isTrash,
    isHome,
    isMyDrive,
    isRecent,
    isStorage,
    isFolderRoute,
    isAnySearch,
    pathname,
  } = route;
  const browser = useBrowser();
  const dispatch = useAppDispatch();
  const listView = useAppSelector((state) => state.general.listView);

  const filesQuery = useFiles(false);
  const foldersQuery = useFolders(false);
  const quickQuery = useQuickFiles(false);
  const folderQuery = useFolder(false);
  const navigate = useNavigate();
  const folderMissing =
    isFolderRoute && folderQuery.isError && !folderQuery.data;

  const files = useMemo(
    () => filesQuery.data?.pages.flat() ?? [],
    [filesQuery.data]
  );
  const folders = !isRecent && !isStorage ? foldersQuery.data ?? [] : [];
  const quickFiles = isHome ? quickQuery.data ?? [] : [];

  const isLoading =
    (!isHome && filesQuery.isLoading) ||
    (!isRecent && !isStorage && foldersQuery.isLoading) ||
    (isHome && quickQuery.isLoading);
  const isError =
    (!isHome && filesQuery.isError) ||
    (!isRecent && !isStorage && foldersQuery.isError) ||
    (isHome && quickQuery.isError);

  // Infinite scroll: keep fetching while the sentinel is visible.
  const { sentinelRef, reachedIntersect } = useInfiniteScroll();
  useEffect(() => {
    if (
      reachedIntersect &&
      !isHome &&
      filesQuery.hasNextPage &&
      !filesQuery.isFetchingNextPage &&
      !filesQuery.isLoading
    ) {
      filesQuery.fetchNextPage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    reachedIntersect,
    isHome,
    filesQuery.hasNextPage,
    filesQuery.isFetchingNextPage,
    filesQuery.isLoading,
    filesQuery.data,
  ]);

  // Restore the scroll position saved when a folder was opened, else go to top.
  const navigationMap = useAppSelector(
    (state) => state.selected.navigationMap[pathname]
  );
  const prevPathname = useRef("");
  useEffect(() => {
    if (!isLoading && navigationMap) {
      scrollDivRef.current?.scrollTo(0, navigationMap.scrollTop);
      dispatch(removeNavigationMap(pathname));
      prevPathname.current = pathname;
    } else if (!isLoading && prevPathname.current !== pathname) {
      scrollDivRef.current?.scrollTo(0, 0);
      prevPathname.current = pathname;
    }
  }, [isLoading, navigationMap, pathname, dispatch, scrollDivRef]);

  // Desktop file drop -> upload into the current folder (Drive's blue overlay).
  const { uploadFiles } = useUploader();
  const canUpload = !isTrash;
  const [uploadDrag, setUploadDrag] = useState(false);
  const dragDepth = useRef(0);
  const isFileDrag = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    return types.includes("Files") && !types.includes(DRAG_MIME);
  };
  useEffect(() => {
    const reset = () => {
      dragDepth.current = 0;
      setUploadDrag(false);
    };
    window.addEventListener("drop", reset);
    window.addEventListener("dragend", reset);
    return () => {
      window.removeEventListener("drop", reset);
      window.removeEventListener("dragend", reset);
    };
  }, []);
  const dragHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !canUpload) return;
      e.preventDefault();
      dragDepth.current += 1;
      setUploadDrag(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !canUpload) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !canUpload) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setUploadDrag(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !canUpload) return;
      e.preventDefault();
      dragDepth.current = 0;
      setUploadDrag(false);
      if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files);
    },
  };
  const uploadTargetName =
    isFolderRoute && folderQuery.data
      ? (folderQuery.data as FolderInterface).name
      : "My Drive";

  // Empty state for the route.
  const typeFilter = browser.typeFilter;
  const visibleFolders = typeFilter === "files" ? [] : folders;
  const visibleFiles = typeFilter === "folders" ? [] : files;
  let emptyKind: EmptyKind | null = null;
  if (!isLoading && !isError) {
    if (isHome) {
      if (!folders.length && !quickFiles.length) emptyKind = "home";
    } else if (!visibleFolders.length && !visibleFiles.length) {
      if ((folders.length || files.length) && typeFilter !== "all") emptyKind = "filtered";
      else if (isAnySearch) emptyKind = "search";
      else if (isTrash) emptyKind = "trash";
      else if (isRecent) emptyKind = "recent";
      else if (isStorage) emptyKind = "storage";
      else if (isMyDrive) emptyKind = "my-drive";
      else emptyKind = "folder";
    }
  }

  const { emptyTrash } = useItemMutations();
  const [emptyingTrash, setEmptyingTrash] = useState(false);
  const trashIsEmpty = pathname === "/trash" && emptyKind === "trash";
  const onEmptyTrash = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setEmptyingTrash(true);
    const emptied = await emptyTrash();
    setEmptyingTrash(false);
    if (emptied && pathname !== "/trash") navigate("/trash");
  };

  const retry = () => {
    filesQuery.refetch();
    foldersQuery.refetch();
    if (isHome) quickQuery.refetch();
  };

  return (
    <div
      ref={browser.rootRef}
      className={classNames("browser", {
        "browser--list": listView || isStorage,
        "browser--grid": !listView && !isStorage,
        "browser--uploading-drag": uploadDrag,
      })}
      onKeyDown={browser.onKeyDown}
      {...dragHandlers}
    >
      <BrowserHeader />
      <BrowserToolbar />
      <div
        className="drive-content browser__scroll"
        ref={scrollDivRef}
        onClick={browser.onBackgroundClick}
        onFocus={browser.onContainerFocus}
        tabIndex={0}
        aria-label="Files"
      >
        <div className="drive-content__inner browser__inner">
          {isTrash && (
            <div className="browser-banner" role="note">
              <Icon name="info" size={20} className="browser-banner__icon" />
              <span className="browser-banner__text">
                Items in trash may be deleted automatically, depending on the
                server&rsquo;s settings.
              </span>
              <Button
                variant="text"
                size="sm"
                className="browser-banner__action"
                onClick={onEmptyTrash}
                disabled={emptyingTrash || trashIsEmpty}
              >
                Empty trash
              </Button>
            </div>
          )}

          {isStorage && <StorageSummary />}

          {folderMissing ? (
            <BrowserNotFound
              onBack={() => navigate(isTrash ? "/trash" : "/my-drive")}
            />
          ) : isError && !isLoading ? (
            <BrowserError onRetry={retry} />
          ) : isLoading ? (
            <BrowserSkeleton
              layout={listView || isStorage ? "list" : "grid"}
              withFolders={!isRecent && !isStorage}
            />
          ) : emptyKind ? (
            <BrowserEmpty
              kind={emptyKind}
              onClearFilter={() => browser.setTypeFilter("all")}
            />
          ) : (
            <>
              <Folders scrollDivRef={scrollDivRef} />
              <QuickAccess />
              <Files />
            </>
          )}

          <div ref={sentinelRef} className="browser__sentinel" aria-hidden="true" />
          {filesQuery.isFetchingNextPage && (
            <div className="browser__more">
              <CircularProgress size={28} />
            </div>
          )}
        </div>
      </div>
      {uploadDrag && <BrowserDropOverlay folderName={uploadTargetName} />}
    </div>
  );
};

const DataForm = memo(({ scrollDivRef }: { scrollDivRef: ScrollRef }) => {
  const { isHome, isRecent, isStorage } = useUtils();
  const { pathname } = useLocation();
  const isFolderRoute =
    pathname.includes("/folder/") || pathname.includes("/folder-trash/");

  // The enabled (fetching) instances of the browser's queries.
  const { data: fileData } = useFiles(!isHome);
  const { data: folderData } = useFolders(!isRecent && !isStorage);
  const { data: quickData } = useQuickFiles(isHome);
  useFolder(isFolderRoute);

  const items = useMemo(() => {
    const map = new Map<string, BrowserItem>();
    if (!isRecent && !isStorage) {
      for (const folder of folderData ?? []) map.set(folder._id, folderToItem(folder));
    }
    if (isHome) {
      for (const file of quickData ?? []) map.set(file._id, fileToItem(file, true));
    } else {
      for (const page of fileData?.pages ?? []) {
        for (const file of page) map.set(file._id, fileToItem(file));
      }
    }
    return map;
  }, [fileData, folderData, quickData, isHome, isRecent, isStorage]);

  return (
    <BrowserProvider items={items} scrollDivRef={scrollDivRef}>
      <BrowserFrame scrollDivRef={scrollDivRef} />
    </BrowserProvider>
  );
});

DataForm.displayName = "DataForm";

export default DataForm;
