import React, { memo, useRef, useState } from "react";
import { FileInterface } from "../../types/file";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import {
  setMainSelect,
  setMultiSelectMode,
  setPopupSelect,
} from "../../reducers/selected";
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
  const selected = useAppSelector(
    (state) => !!state.selected.multiSelectMap[file._id]
  );
  const selecting = useAppSelector(
    (state) => state.selected.multiSelectCount > 0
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
  const pointerType = useRef("mouse");
  const dispatch = useAppDispatch();
  const thumbnail = `${getBackendURL()}/file-service/thumbnail/${
    file.metadata.thumbnailID
  }`;
  const item = { type: "file" as const, id: file._id, file, folder: null };

  const open = () => dispatch(setPopupSelect({ type: "file", file }));
  const toggle = () => dispatch(setMultiSelectMode([item]));

  // Same model as the file browser: click selects, double click opens,
  // Ctrl/Cmd click adds; on touch a tap opens, or toggles while selecting.
  const mediaItemClick = (e: React.MouseEvent<HTMLDivElement, MouseEvent>) => {
    if (e.metaKey || e.ctrlKey) return toggle();
    if (pointerType.current === "touch") {
      if (selecting) toggle();
      else open();
      return;
    }
    dispatch(setMainSelect(item));
  };

  const toggleSelect = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    toggle();
  };

  const openMenu = (e: React.MouseEvent) => {
    if (!selected) dispatch(setMainSelect(item));
    onContextMenu(e);
  };

  return (
    <div
      className={classNames("media-tile", {
        "media-tile--selected": selected,
        "media-tile--selecting": selecting,
      })}
      role="button"
      tabIndex={0}
      aria-label={`${file.metadata.isVideo ? "Video" : "Photo"} ${file.filename}`}
      aria-pressed={selected}
      onPointerDown={(e) => (pointerType.current = e.pointerType || "mouse")}
      onClick={mediaItemClick}
      onDoubleClick={(e) => {
        if (e.metaKey || e.ctrlKey || pointerType.current === "touch") return;
        open();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          open();
        } else if (e.key === " ") {
          e.preventDefault();
          toggleSelect(e);
        }
      }}
      onContextMenu={openMenu}
      onTouchStart={(e) =>
        onTouchStart(e, () => {
          if (!selected) dispatch(setMainSelect(item));
        })
      }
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
