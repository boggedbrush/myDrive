import DataForm from "../Dataform/Dataform";
import RightSection from "../RightSection/RightSection";
import { memo, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { resetMultiSelect } from "../../reducers/selected";
import classNames from "classnames";
import LeftSection from "../LeftSection/LeftSection";
import { useUtils } from "../../hooks/utils";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import LazyBoundary from "../LazyBoundary/LazyBoundary";
import lazyWithRetry from "../../utils/lazyWithRetry";
import { Skeleton } from "../ui";
import { resetMoveModal, resetPopupSelect, resetShareModal } from "../../reducers/selected";

// Opened on demand, so they are separate chunks: the media gallery and the
// preview / share / move overlays.
const Medias = lazyWithRetry(() => import("../Medias/Medias"));
const PhotoViewerPopup = lazyWithRetry(
  () => import("../PhotoViewerPopup/PhotoViewerPopup"),
);
const FileInfoPopup = lazyWithRetry(
  () => import("../FileInfoPopup/FileInfoPopup"),
);
const SharePopup = lazyWithRetry(() => import("../SharePopup/SharePopup"));
const MoverPopup = lazyWithRetry(() => import("../MoverPopup/MoverPopup"));

/** Same frame as the gallery while it loads, so the page does not jump. */
const MediasFallback = () => (
  <div className="drive-content media-page" aria-busy="true">
    <div className="media-page__inner">
      <h1 className="media-page__title">Media</h1>
      <div className="media-page__toolbar" />
      <div className="media-grid" aria-label="Loading media">
        {Array.from({ length: 24 }).map((_, i) => (
          <Skeleton key={i} variant="rounded" className="media-grid__skeleton" />
        ))}
      </div>
    </div>
  </div>
);

/**
 * App shell body: sidebar | rounded content panel | details panel.
 * The content panel (.drive-main) frames Dataform / Medias, which keep their
 * own scroll container (scrollDivRef). The details panel is a sibling frame
 * that slides open while an item is selected.
 */
const MainSection = memo(() => {
  const popupModalItem = useAppSelector(
    (state) => state.selected.popupModal.file
  );
  const shareModalItem = useAppSelector(
    (state) => state.selected.shareModal.file
  );
  const moveModalItemType = useAppSelector(
    (state) => state.selected.moveModal.type
  );
  const detailsOpen = useAppSelector((state) => state.selected.detailsOpen);
  const scrollDivRef = useRef<HTMLDivElement>(null);
  const dispatch = useAppDispatch();
  const { pathname } = useLocation();

  // A selection belongs to the page it was made on.
  useEffect(() => {
    dispatch(resetMultiSelect());
  }, [pathname, dispatch]);

  const isMediaSelected =
    popupModalItem?.metadata.isVideo || popupModalItem?.metadata.hasThumbnail;
  const isFileInfoSelected = !isMediaSelected && popupModalItem;

  const { isMedia } = useUtils();
  return (
    <div className="drive-shell">
      {isMediaSelected && (
        <LazyBoundary
          variant="overlay"
          onDismiss={() => dispatch(resetPopupSelect())}
        >
          <PhotoViewerPopup file={popupModalItem} key={popupModalItem._id} />
        </LazyBoundary>
      )}

      {isFileInfoSelected && (
        <LazyBoundary
          variant="overlay"
          onDismiss={() => dispatch(resetPopupSelect())}
        >
          <FileInfoPopup />
        </LazyBoundary>
      )}

      {shareModalItem && (
        <LazyBoundary
          variant="overlay"
          onDismiss={() => dispatch(resetShareModal())}
        >
          <SharePopup />
        </LazyBoundary>
      )}

      {moveModalItemType && (
        <LazyBoundary
          variant="overlay"
          onDismiss={() => dispatch(resetMoveModal())}
        >
          <MoverPopup />
        </LazyBoundary>
      )}

      <LeftSection scrollDivRef={scrollDivRef} />

      <div className="drive-layout">
        <main className="drive-main" id="drive-main">
          {!isMedia ? (
            <DataForm scrollDivRef={scrollDivRef} />
          ) : (
            <LazyBoundary variant="region" fallback={<MediasFallback />}>
              <Medias scrollDivRef={scrollDivRef} />
            </LazyBoundary>
          )}
        </main>

        <aside
          className={classNames("drive-details-frame", {
            "drive-details-frame--open": detailsOpen,
          })}
          aria-label="Details"
          aria-hidden={!detailsOpen}
        >
          <div className="drive-details-frame__panel">
            <RightSection />
          </div>
        </aside>
      </div>
    </div>
  );
});

MainSection.displayName = "MainSection";

export default MainSection;
