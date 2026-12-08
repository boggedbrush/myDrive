import React, { memo, useMemo, useState } from "react";
import classNames from "classnames";
import { useAppSelector } from "../../hooks/store";
import { FileInterface } from "../../types/file";
import getBackendURL from "../../utils/getBackendURL";
import { useUtils } from "../../hooks/utils";
import { FileTypeIcon, Icon } from "../ui";
import { fileToItem } from "../BrowserContext/BrowserContext";
import {
  ItemContextMenu,
  ItemLayout,
  ItemMoreButton,
  ItemQuickActions,
  OwnerMe,
  useBrowserItem,
} from "../BrowserContext/BrowserItemParts";
import {
  formatBrowserDate,
  formatBrowserDateLong,
  formatBrowserSize,
} from "../BrowserContext/browserFormat";

interface FileItemProps {
  file: FileInterface;
  /** Storage page row (size column prominent). */
  storageListMode?: boolean;
  /** Defaults to the list/grid preference. */
  layout?: ItemLayout;
  /** Home "Suggested files" item. */
  quick?: boolean;
}

/** Thumbnail with the large type icon as fallback (grid cards). */
export const FilePreview = ({ file }: { file: FileInterface }) => {
  const loadThumbnailsDisabled = useAppSelector(
    (state) => state.general.loadThumbnailsDisabled
  );
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const hasThumbnail =
    file.metadata.hasThumbnail && !loadThumbnailsDisabled && !failed;
  const thumbnailURL = `${getBackendURL()}/file-service/thumbnail/${file.metadata.thumbnailID}`;

  return (
    <div className="browser-card__preview">
      {hasThumbnail && (
        <img
          className={classNames("browser-card__thumb disable-force-touch", {
            "browser-card__thumb--loaded": loaded,
          })}
          src={thumbnailURL}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      )}
      {(!hasThumbnail || !loaded) && (
        <span className="browser-card__type-preview" aria-hidden="true">
          <FileTypeIcon filename={file.filename} size={64} />
        </span>
      )}
      {file.metadata.isVideo && loaded && (
        <span className="browser-card__play" aria-hidden="true">
          <Icon name="play" filled size={28} />
        </span>
      )}
    </div>
  );
};

const FileItem: React.FC<FileItemProps> = memo((props) => {
  const { file, storageListMode, quick } = props;
  const listView = useAppSelector((state) => state.general.listView);
  const { isStorage, isTrash } = useUtils();
  const layout: ItemLayout =
    props.layout || (storageListMode || listView ? "list" : "grid");
  const item = useMemo(() => fileToItem(file, !!quick), [file, quick]);
  const { rootProps, selected, dropTarget, dragging, openMenuFromButton, menu } =
    useBrowserItem(item, layout);

  // In the trash the date shown is when the item was trashed.
  const dateValue = isTrash ? file.metadata.trashedAt : file.uploadDate;
  const modified = formatBrowserDate(dateValue);
  const modifiedLong = formatBrowserDateLong(dateValue);
  const datePrefix = isTrash ? "Trashed" : "Modified";
  const size = formatBrowserSize(file.metadata.size ?? file.length);

  if (layout === "list") {
    const storage = storageListMode || isStorage;
    return (
      <div
        role="row"
        className={classNames("browser-row", {
          "browser-row--selected": selected,
          "browser-row--drop": dropTarget,
          "browser-row--dragging": dragging,
          "browser-row--menu-open": menu.contextMenuState.selected,
        })}
        {...rootProps}
      >
        <div role="gridcell" className="browser-row__name">
          <FileTypeIcon filename={file.filename} size={24} className="browser-row__icon" />
          <span className="browser-row__text">
            <span className="browser-row__title" title={file.filename}>
              {file.filename}
            </span>
            <span className="browser-row__meta">
              {storage ? `${size} · Modified ${modified}` : `${datePrefix} ${modified}`}
            </span>
          </span>
          {!storage && <ItemQuickActions item={item} />}
        </div>
        {!storage && (
          <div role="gridcell" className="browser-row__owner">
            <OwnerMe />
          </div>
        )}
        <div role="gridcell" className="browser-row__modified" title={modifiedLong}>
          {modified}
        </div>
        <div
          role="gridcell"
          className={classNames("browser-row__size", {
            "browser-row__size--strong": storage,
          })}
        >
          {size}
        </div>
        <div role="gridcell" className="browser-row__more">
          <ItemMoreButton item={item} onClick={openMenuFromButton} />
        </div>
        <ItemContextMenu item={item} menu={menu} />
      </div>
    );
  }

  return (
    <div
      role="option"
      className={classNames("browser-card", {
        "browser-card--selected": selected,
        "browser-card--dragging": dragging,
        "browser-card--menu-open": menu.contextMenuState.selected,
      })}
      aria-label={file.filename}
      {...rootProps}
    >
      <div className="browser-card__header">
        <FileTypeIcon filename={file.filename} size={20} className="browser-card__icon" />
        <span className="browser-card__title" title={file.filename}>
          {file.filename}
        </span>
        <ItemMoreButton item={item} onClick={openMenuFromButton} />
      </div>
      <FilePreview file={file} />
      <div className="browser-card__footer" title={modifiedLong}>
        {isStorage ? `${size} used` : `${datePrefix} ${modified}`}
      </div>
      <ItemContextMenu item={item} menu={menu} />
    </div>
  );
});

FileItem.displayName = "FileItem";

export default FileItem;
