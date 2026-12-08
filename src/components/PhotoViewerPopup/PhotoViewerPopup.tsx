import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import classNames from "classnames";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { deleteVideoTokenAPI, getVideoTokenAPI } from "../../api/filesAPI";
import {
  resetPopupSelect,
  setMainSelect,
  setPopupSelect,
} from "../../reducers/selected";
import { useFiles, useQuickFiles } from "../../hooks/files";
import { useActions } from "../../hooks/actions";
import { FileInterface } from "../../types/file";
import getBackendURL from "../../utils/getBackendURL";
import formatStorageSize from "../../utils/formatStorageSize";
import {
  Button,
  CircularProgress,
  FILE_KIND_LABELS,
  FileTypeIcon,
  getFileKind,
  Icon,
  IconButton,
  Menu,
  MenuDivider,
  MenuItem,
  useMenu,
} from "../ui";
import { ViewerIcon } from "./ViewerIcons";

interface PhotoViewerPopupProps {
  file: FileInterface;
}

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const SWIPE_DISTANCE = 60;

const isMediaFile = (f: FileInterface) =>
  f.metadata.hasThumbnail || f.metadata.isVideo;

const useIsMobile = () => {
  const query = "(max-width: 1099.98px)";
  const [mobile, setMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const handler = () => setMobile(mql.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);
  return mobile;
};

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const PhotoViewerPopup: React.FC<PhotoViewerPopupProps> = memo((props) => {
  const { file } = props;
  const isVideo = file.metadata.isVideo;
  const [video, setVideo] = useState("");
  const [isVideoLoading, setIsVideoLoading] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [isImageLoading, setIsImageLoading] = useState(
    file.metadata.hasThumbnail && !isVideo
  );
  const [imageError, setImageError] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [endReached, setEndReached] = useState(false);
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const lastVideoEl = useRef<HTMLVideoElement | null>(null);
  const setVideoEl = useCallback((node: HTMLVideoElement | null) => {
    if (node) lastVideoEl.current = node;
  }, []);
  const loadingNextPage = useRef(false);
  const scaleRef = useRef(1);
  const posRef = useRef({ x: 0, y: 0 });
  scaleRef.current = scale;
  posRef.current = pos;

  const type = useAppSelector((state) => state.selected.popupModal.type)!;
  const thumbnailURL = `${getBackendURL()}/file-service/full-thumbnail/${
    file._id
  }`;
  const { data: quickFiles } = useQuickFiles(false);
  const { data: files, fetchNextPage, hasNextPage } = useFiles(false);
  const dispatch = useAppDispatch();
  const isMobile = useIsMobile();
  const moreMenu = useMenu();
  const moreMenuOpenRef = useRef(false);
  moreMenuOpenRef.current = moreMenu.open;
  const { renameItem, trashItem, openMoveItemModal, openShareItemModal, downloadItem } =
    useActions({ quickItemMode: type === "quick-item" });

  // ---- Previous / next --------------------------------------------------

  const siblings = useMemo(() => {
    const list =
      type === "quick-item" ? quickFiles ?? [] : files?.pages.flat() ?? [];
    return list.filter(isMediaFile);
  }, [type, quickFiles, files]);
  const index = siblings.findIndex((f) => f._id === file._id);
  const prevItem = index > 0 ? siblings[index - 1] : undefined;
  const nextItem = index >= 0 ? siblings[index + 1] : undefined;
  const canFetchMore = type !== "quick-item" && !!hasNextPage && !endReached;
  const showPrev = !!prevItem;
  const showNext = !!nextItem || canFetchMore;

  const selectItem = (item: FileInterface) => {
    dispatch(
      setPopupSelect({
        type: type === "quick-item" ? "quick-item" : "file",
        file: item,
      })
    );
    dispatch(
      setMainSelect({
        file: item,
        id: item._id,
        type: "file",
        folder: null,
      })
    );
  };

  const goToPreviousItem = () => {
    if (prevItem) selectItem(prevItem);
  };

  const goToNextItem = async () => {
    if (nextItem) {
      selectItem(nextItem);
      return;
    }
    if (type === "quick-item" || !canFetchMore || loadingNextPage.current) {
      return;
    }
    loadingNextPage.current = true;
    try {
      const response = await fetchNextPage();
      const pages = response.data?.pages;
      if (!pages) return;
      const filtered = pages.flat().filter(isMediaFile);
      const current = filtered.findIndex((f) => f._id === file._id);
      const fetched = filtered[current + 1];
      if (fetched) selectItem(fetched);
      else setEndReached(true);
    } finally {
      loadingNextPage.current = false;
    }
  };

  const closePhotoViewer = () => {
    dispatch(resetPopupSelect());
  };

  // ---- Video (stream token flow) ----------------------------------------

  const getVideo = useCallback(async () => {
    try {
      setIsVideoLoading(true);
      setVideoError(false);
      setVideo("");
      await getVideoTokenAPI();
      const videoURL = `${getBackendURL()}/file-service/stream-video/${
        file._id
      }`;
      setVideo(videoURL);
      setIsVideoLoading(false);
    } catch (e) {
      console.log("Error getting video", e);
      setIsVideoLoading(false);
      setVideoError(true);
    }
  }, [file._id]);

  useEffect(() => {
    if (!isVideo) return;
    getVideo();
    return () => {
      // Always release the stream token when the video closes or changes.
      deleteVideoTokenAPI().catch(() => {});
      // The ref is nulled on unmount, so keep the last mounted element.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      const el = lastVideoEl.current;
      if (el) {
        el.pause();
        el.src = "";
      }
      setVideo("");
    };
  }, [isVideo, getVideo]);

  useEffect(() => {
    const handleBack = () => closePhotoViewer();
    window.addEventListener("popstate", handleBack);
    return () => window.removeEventListener("popstate", handleBack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Focus trap / restore ---------------------------------------------

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => rootRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  const onRootKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !rootRef.current) return;
    const nodes = Array.from(
      rootRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)
    ).filter((n) => n.offsetParent !== null);
    if (!nodes.length) {
      e.preventDefault();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === rootRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // ---- Zoom and pan -----------------------------------------------------

  const clampPos = useCallback((x: number, y: number, s: number) => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage || s <= 1) return { x: 0, y: 0 };
    const maxX = Math.max(0, (img.offsetWidth * s - stage.clientWidth) / 2);
    const maxY = Math.max(0, (img.offsetHeight * s - stage.clientHeight) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y)),
    };
  }, []);

  // focal point is relative to the stage centre
  const zoomTo = useCallback(
    (next: number, focal = { x: 0, y: 0 }) => {
      const old = scaleRef.current;
      const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
      if (s === old) return;
      const ratio = s / old;
      const p = posRef.current;
      setScale(s);
      setPos(
        clampPos(
          focal.x - (focal.x - p.x) * ratio,
          focal.y - (focal.y - p.y) * ratio,
          s
        )
      );
    },
    [clampPos]
  );

  const zoomIn = () => zoomTo(scaleRef.current * 1.4);
  const zoomOut = () => zoomTo(scaleRef.current / 1.4);
  const resetZoom = () => {
    setScale(1);
    setPos({ x: 0, y: 0 });
  };

  const focalFromEvent = (clientX: number, clientY: number) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return {
      x: clientX - (rect.left + rect.width / 2),
      y: clientY - (rect.top + rect.height / 2),
    };
  };

  const imageReady = !isVideo && !imageError && !isImageLoading;

  // Wheel / trackpad pinch zoom needs a non-passive listener.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !imageReady) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rate = e.ctrlKey ? 0.01 : 0.0015;
      zoomTo(
        scaleRef.current * Math.exp(-e.deltaY * rate),
        focalFromEvent(e.clientX, e.clientY)
      );
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [imageReady, zoomTo]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
    pinchDist: 0,
    pinchScale: 1,
    moved: false,
  });

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if ((e.target as HTMLElement).closest("video")) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 1) {
      g.startX = e.clientX;
      g.startY = e.clientY;
      g.panX = posRef.current.x;
      g.panY = posRef.current.y;
      g.moved = false;
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      g.pinchDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      g.pinchScale = scaleRef.current;
      g.moved = true;
    }
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 2 && imageReady) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      zoomTo(
        g.pinchScale * (dist / g.pinchDist),
        focalFromEvent((a.x + b.x) / 2, (a.y + b.y) / 2)
      );
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) g.moved = true;
    if (scaleRef.current > 1 && imageReady && pointers.current.size === 1) {
      setDragging(true);
      setPos(clampPos(g.panX + dx, g.panY + dy, scaleRef.current));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const g = gesture.current;
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(e.pointerId);
    setDragging(false);
    if (
      wasSingle &&
      e.pointerType !== "mouse" &&
      scaleRef.current <= 1 &&
      e.type === "pointerup"
    ) {
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      if (Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) goToNextItem();
        else goToPreviousItem();
      }
    }
  };

  const onStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (gesture.current.moved) return;
    closePhotoViewer();
  };

  const onImageDoubleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (scaleRef.current > 1) resetZoom();
    else zoomTo(2.5, focalFromEvent(e.clientX, e.clientY));
  };

  // ---- Keyboard ---------------------------------------------------------

  const keyHandlers = useRef({
    close: closePhotoViewer,
    prev: goToPreviousItem,
    next: goToNextItem,
    zoomIn,
    zoomOut,
    resetZoom,
    canZoom: false,
  });
  keyHandlers.current = {
    close: closePhotoViewer,
    prev: goToPreviousItem,
    next: goToNextItem,
    zoomIn,
    zoomOut,
    resetZoom,
    canZoom: imageReady,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || moreMenuOpenRef.current) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      // Another dialog (rename, share, move) sits on top: leave keys to it.
      if (
        document.querySelector(".ui-dialog-scrim") ||
        (e.key === "Escape" && document.querySelector('[role="menu"]'))
      ) {
        return;
      }
      const h = keyHandlers.current;
      // The native video player owns arrows / space while it has focus.
      const inVideo = el?.tagName === "VIDEO";
      switch (e.key) {
        case "Escape":
          h.close();
          break;
        case "ArrowLeft":
          if (inVideo) return;
          h.prev();
          break;
        case "ArrowRight":
          if (inVideo) return;
          h.next();
          break;
        case "+":
        case "=":
          if (h.canZoom) h.zoomIn();
          break;
        case "-":
        case "_":
          if (h.canZoom) h.zoomOut();
          break;
        case "0":
          if (h.canZoom) h.resetZoom();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // ---- Render -----------------------------------------------------------

  const download = () => downloadItem(file);
  const uploaded = new Date(file.uploadDate);
  const uploadedLabel = isNaN(uploaded.getTime())
    ? ""
    : uploaded.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
  const showError = isVideo ? videoError : imageError;
  const showSpinner = isVideo
    ? isVideoLoading && !videoError
    : isImageLoading && !imageError;

  return (
    <div
      ref={rootRef}
      id="outer-wrapper"
      className="media-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview of ${file.filename}`}
      tabIndex={-1}
      onKeyDown={onRootKeyDown}
    >
      <header className="media-viewer__bar">
        <IconButton
          icon="arrow-back"
          label="Close"
          className="media-viewer__btn"
          onClick={closePhotoViewer}
          tooltipPlacement="bottom"
        />
        <FileTypeIcon
          filename={file.filename}
          kind={isVideo ? "video" : "image"}
          size={24}
          className="media-viewer__type"
        />
        <h2 className="media-viewer__title" title={file.filename}>
          {file.filename}
        </h2>
        <div className="media-viewer__actions">
          {!isMobile && (
            <>
              <IconButton
                icon="download"
                label="Download"
                className="media-viewer__btn"
                onClick={download}
              />
              <IconButton
                icon="share"
                label="Share"
                className="media-viewer__btn"
                onClick={() => openShareItemModal(file)}
              />
              <IconButton
                icon="info"
                label="Details"
                className="media-viewer__btn"
                selected={detailsOpen}
                aria-pressed={detailsOpen}
                onClick={() => setDetailsOpen((v) => !v)}
              />
            </>
          )}
          <IconButton
            ref={moreMenu.anchorRef}
            icon="more-vert"
            label="More actions"
            className="media-viewer__btn"
            aria-haspopup="menu"
            aria-expanded={moreMenu.open}
            onClick={moreMenu.toggle}
          />
        </div>
      </header>

      <Menu
        {...moreMenu.props}
        placement="bottom-end"
        className="media-viewer__menu"
        aria-label="More actions"
      >
        {isMobile && (
          <>
            <MenuItem icon="download" onSelect={download}>
              Download
            </MenuItem>
            <MenuItem icon="share" onSelect={() => openShareItemModal(file)}>
              Share
            </MenuItem>
            <MenuItem icon="info" onSelect={() => setDetailsOpen((v) => !v)}>
              Details
            </MenuItem>
            <MenuDivider />
          </>
        )}
        <MenuItem icon="rename" onSelect={() => renameItem(file)}>
          Rename
        </MenuItem>
        <MenuItem icon="move" onSelect={() => openMoveItemModal(file)}>
          Move
        </MenuItem>
        <MenuDivider />
        <MenuItem icon="delete" onSelect={() => trashItem(file)}>
          Move to trash
        </MenuItem>
      </Menu>

      <div
        ref={stageRef}
        className={classNames("media-viewer__stage", {
          "media-viewer__stage--details": detailsOpen && !isMobile,
          "media-viewer__stage--zoomed": scale > 1,
          "media-viewer__stage--dragging": dragging,
        })}
        onClick={onStageClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {showSpinner && (
          <div className="media-viewer__spinner" role="status">
            <CircularProgress size={48} aria-label="Loading preview" />
          </div>
        )}

        {!isVideo && !imageError && (
          <img
            ref={imgRef}
            src={thumbnailURL}
            alt={file.filename}
            draggable={false}
            className={classNames("media-viewer__image", {
              "media-viewer__image--loading": isImageLoading,
            })}
            style={{
              transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${scale})`,
            }}
            onLoad={() => setIsImageLoading(false)}
            onError={() => {
              setIsImageLoading(false);
              setImageError(true);
            }}
            onDoubleClick={onImageDoubleClick}
          />
        )}

        {isVideo && !isVideoLoading && !videoError && (
          <video
            ref={setVideoEl}
            src={video}
            className="media-viewer__video"
            controls
            autoPlay
            onError={() => setVideoError(true)}
          />
        )}

        {showError && (
          <div className="media-viewer__error" role="alert">
            <ViewerIcon name="broken-image" size={48} />
            <p className="media-viewer__error-title">Couldn&apos;t preview file</p>
            <p className="media-viewer__error-text">{file.filename}</p>
            <Button variant="filled" icon="download" onClick={download}>
              Download
            </Button>
          </div>
        )}
      </div>

      {showPrev && (
        <div className="media-viewer__nav media-viewer__nav--prev">
          <button
            type="button"
            className="media-viewer__nav-btn"
            aria-label="Previous"
            onClick={goToPreviousItem}
          >
            <Icon name="chevron-left" size={32} />
          </button>
        </div>
      )}
      {showNext && (
        <div className="media-viewer__nav media-viewer__nav--next">
          <button
            type="button"
            className="media-viewer__nav-btn"
            aria-label="Next"
            onClick={goToNextItem}
          >
            <Icon name="chevron-right" size={32} />
          </button>
        </div>
      )}

      {imageReady && (
        <div
          className={classNames("media-viewer__zoom", {
            "media-viewer__zoom--details": detailsOpen && !isMobile,
          })}
          role="toolbar"
          aria-label="Zoom"
        >
          <IconButton
            label="Zoom out"
            size="sm"
            className="media-viewer__btn"
            disabled={scale <= MIN_SCALE}
            onClick={zoomOut}
          >
            <ViewerIcon name="zoom-out" size={20} />
          </IconButton>
          <IconButton
            label="Fit to screen"
            size="sm"
            className="media-viewer__btn"
            disabled={scale === 1}
            onClick={resetZoom}
          >
            <ViewerIcon name="fit-screen" size={20} />
          </IconButton>
          <IconButton
            label="Zoom in"
            size="sm"
            className="media-viewer__btn"
            disabled={scale >= MAX_SCALE}
            onClick={zoomIn}
          >
            <ViewerIcon name="zoom-in" size={20} />
          </IconButton>
        </div>
      )}

      {detailsOpen && (
        <aside className="media-viewer__details" aria-label="Details">
          <div className="media-viewer__details-head">
            <h3>Details</h3>
            <IconButton
              icon="close"
              label="Close details"
              size="sm"
              onClick={() => setDetailsOpen(false)}
            />
          </div>
          <dl>
            <dt>Name</dt>
            <dd>{file.filename}</dd>
            <dt>Type</dt>
            <dd>{FILE_KIND_LABELS[getFileKind(file.filename)]}</dd>
            <dt>Size</dt>
            <dd>{formatStorageSize(file.length)}</dd>
            {uploadedLabel && (
              <>
                <dt>Uploaded</dt>
                <dd>{uploadedLabel}</dd>
              </>
            )}
          </dl>
        </aside>
      )}
    </div>
  );
});

export default PhotoViewerPopup;
