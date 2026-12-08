import React, { memo, useRef, useState } from "react";
import { FileInterface } from "../../types/file";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import {
  setMainSelect,
  setMultiSelectMode,
  setPopupSelect,
} from "../../reducers/selected";
import mobilecheck from "../../utils/mobileCheck";
import classNames from "classnames";
import { useContextMenu } from "../../hooks/contextMenu";
import ContextMenu from "../ContextMenu/ContextMenu";
import getBackendURL from "../../utils/getBackendURL";
import { Icon } from "../ui";

type MediaItemType = {
  file: FileInterface;
};

const MediaItem: React.FC<MediaItemType> = memo(({ file }) => {
  const [thumbnailError, setThumbnailError] = useState(false);
  const elementSelected = useAppSelector((state) => {
    if (state.selected.mainSection.type !== "file") return false;
    return state.selected.mainSection.id === file._id;
  });
  const elementMultiSelected = useAppSelector((state) => {
    if (!state.selected.multiSelectMode) return false;
    const selected = state.selected.multiSelectMap[file._id];
    return selected && selected.type === "file";
  });
  const multiSelectMode = useAppSelector(
    (state) => state.selected.multiSelectMode
  );
  const {
    onContextMenu,
    closeContextMenu,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    clickStopPropagation,
    ...contextMenuState
  } = useContextMenu();
  const lastSelected = useRef(0);
  const dispatch = useAppDispatch();
  const thumbnail = `${getBackendURL()}/file-service/thumbnail/${
    file.metadata.thumbnailID
  }`;

  // TODO: See if we can memoize this and remove any
  const mediaItemClick = (e: React.MouseEvent<HTMLDivElement, MouseEvent>) => {
    const multiSelectKey = e.metaKey || e.ctrlKey;
    if (multiSelectMode || multiSelectKey) {
      dispatch(
        setMultiSelectMode([
          {
            type: "file",
            id: file._id,
            file: file,
            folder: null,
          },
        ])
      );
      return;
    }
    const currentDate = Date.now();

    if (!elementSelected) {
      // dispatch(startSetSelectedItem(file._id, true, true));
      dispatch(
        setMainSelect({ file, id: file._id, type: "file", folder: null })
      );
      lastSelected.current = Date.now();
      return;
    }

    const isMobile = mobilecheck();

    if (isMobile || currentDate - lastSelected.current < 1500) {
      dispatch(setPopupSelect({ type: "file", file }));
    }

    lastSelected.current = Date.now();
  };

  const toggleSelect = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    dispatch(
      setMultiSelectMode([
        { type: "file", id: file._id, file: file, folder: null },
      ])
    );
  };

  const selected = elementSelected || elementMultiSelected;

  return (
    <div
      className={classNames("media-tile", {
        "media-tile--selected": selected,
        "media-tile--selecting": multiSelectMode,
      })}
      role="button"
      tabIndex={0}
      aria-label={`${file.metadata.isVideo ? "Video" : "Photo"} ${file.filename}`}
      aria-pressed={selected}
      onClick={mediaItemClick}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          dispatch(setPopupSelect({ type: "file", file }));
        } else if (e.key === " ") {
          e.preventDefault();
          toggleSelect(e);
        }
      }}
      onContextMenu={onContextMenu}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      {contextMenuState.selected && (
        <div onClick={clickStopPropagation}>
          <ContextMenu
            quickItemMode={false}
            contextSelected={contextMenuState}
            closeContext={closeContextMenu}
            file={file}
          />
        </div>
      )}
      <div className="media-tile__frame">
        {!thumbnailError && (
          <img
            className="media-tile__image disable-force-touch"
            src={thumbnail}
            alt=""
            loading="lazy"
            draggable={false}
            onError={() => setThumbnailError(true)}
          />
        )}
        {thumbnailError && (
          <div className="media-tile__error" title="Couldn't load thumbnail">
            <Icon name="error" size={28} />
          </div>
        )}
        <div className="media-tile__scrim" aria-hidden="true" />
      </div>
      {file.metadata.isVideo && (
        <span className="media-tile__badge" aria-hidden="true">
          <Icon name="play" size={16} filled />
        </span>
      )}
      <button
        type="button"
        className="media-tile__check"
        aria-label={selected ? "Deselect" : "Select"}
        aria-pressed={selected}
        tabIndex={-1}
        onClick={toggleSelect}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Icon name="check" size={16} />
      </button>
    </div>
  );
});

export default MediaItem;
