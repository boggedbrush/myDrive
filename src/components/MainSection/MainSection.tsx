import DataForm from "../Dataform/Dataform";
import RightSection from "../RightSection/RightSection";
import { memo, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { resetMultiSelect } from "../../reducers/selected";
import classNames from "classnames";
import LeftSection from "../LeftSection/LeftSection";
import { useUtils } from "../../hooks/utils";
import Medias from "../Medias/Medias";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import PhotoViewerPopup from "../PhotoViewerPopup/PhotoViewerPopup";
import FileInfoPopup from "../FileInfoPopup/FileInfoPopup";
import SharePopup from "../SharePopup/SharePopup";
import MoverPopup from "../MoverPopup/MoverPopup";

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
        <PhotoViewerPopup file={popupModalItem} key={popupModalItem._id} />
      )}

      {isFileInfoSelected && <FileInfoPopup />}

      {shareModalItem && <SharePopup />}

      {moveModalItemType && <MoverPopup />}

      <LeftSection scrollDivRef={scrollDivRef} />

      <div className="drive-layout">
        <main className="drive-main" id="drive-main">
          {!isMedia ? (
            <DataForm scrollDivRef={scrollDivRef} />
          ) : (
            <Medias scrollDivRef={scrollDivRef} />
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
