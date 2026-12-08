import React, { memo, useMemo } from "react";
import classNames from "classnames";
import { useAppSelector } from "../../hooks/store";
import { useUtils } from "../../hooks/utils";
import { FolderInterface } from "../../types/folders";
import { FileTypeIcon } from "../ui";
import { folderToItem } from "../BrowserContext/BrowserContext";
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
} from "../BrowserContext/browserFormat";

interface FolderItemProps {
  folder: FolderInterface;
  /** Kept for compatibility: navigation scroll position comes from the browser context. */
  scrollDivRef?: React.RefObject<HTMLDivElement | null>;
  /** Defaults to the list/grid preference. */
  layout?: ItemLayout;
  /** Home "Suggested folders" card (two lines, "In My Drive"). */
  suggested?: boolean;
}

const FolderItem: React.FC<FolderItemProps> = memo((props) => {
  const { folder, suggested } = props;
  const listView = useAppSelector((state) => state.general.listView);
  const layout: ItemLayout = props.layout || (listView ? "list" : "grid");
  const item = useMemo(() => folderToItem(folder), [folder]);
  const { rootProps, selected, dropTarget, dragging, openMenuFromButton, menu } =
    useBrowserItem(item, layout);

  // Folders sort by creation date on the server, so that is the date shown
  // (in the trash: when the folder was trashed).
  const { isTrash } = useUtils();
  const dateValue = isTrash ? folder.trashedAt : folder.createdAt;
  const modified = formatBrowserDate(dateValue);
  const modifiedLong = formatBrowserDateLong(dateValue);

  if (layout === "list") {
    return (
      <div
        role="row"
        className={classNames("browser-row browser-row--folder", {
          "browser-row--selected": selected,
          "browser-row--drop": dropTarget,
          "browser-row--dragging": dragging,
          "browser-row--menu-open": menu.contextMenuState.selected,
        })}
        {...rootProps}
      >
        <div role="gridcell" className="browser-row__name">
          <FileTypeIcon kind="folder" size={24} className="browser-row__icon" />
          <span className="browser-row__text">
            <span className="browser-row__title" title={folder.name}>
              {folder.name}
            </span>
            <span className="browser-row__meta">
              {isTrash ? "Trashed" : "Modified"} {modified}
            </span>
          </span>
          <ItemQuickActions item={item} />
        </div>
        <div role="gridcell" className="browser-row__owner">
          <OwnerMe />
        </div>
        <div role="gridcell" className="browser-row__modified" title={modifiedLong}>
          {modified}
        </div>
        <div role="gridcell" className="browser-row__size">
          —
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
      className={classNames("browser-folder", {
        "browser-folder--suggested": suggested,
        "browser-folder--selected": selected,
        "browser-folder--drop": dropTarget,
        "browser-folder--dragging": dragging,
        "browser-folder--menu-open": menu.contextMenuState.selected,
      })}
      aria-label={folder.name}
      {...rootProps}
    >
      <FileTypeIcon kind="folder" size={24} className="browser-folder__icon" />
      <span className="browser-folder__text">
        <span className="browser-folder__title" title={folder.name}>
          {folder.name}
        </span>
        {suggested && <span className="browser-folder__meta">In My Drive</span>}
      </span>
      <ItemMoreButton item={item} onClick={openMenuFromButton} />
      <ItemContextMenu item={item} menu={menu} />
    </div>
  );
});

FolderItem.displayName = "FolderItem";

export default FolderItem;
