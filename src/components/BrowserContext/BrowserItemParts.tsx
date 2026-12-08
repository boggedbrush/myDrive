/**
 * Shared pieces of a browser item (list row / grid card / folder chip):
 * interaction props, hover quick actions, the more button and the context
 * menu mount. FileItem, FolderItem and QuickAccessItem use these.
 */
import React, { useCallback } from "react";
import ContextMenu from "../ContextMenu/ContextMenu";
import { useContextMenu } from "../../hooks/contextMenu";
import { useUtils } from "../../hooks/utils";
import { useAppSelector } from "../../hooks/store";
import { Avatar, IconButton } from "../ui";
import { BrowserItem, useBrowser, useItemSelected } from "./BrowserContext";

export type ItemLayout = "list" | "grid";

/** Interaction wiring for one item. */
export const useBrowserItem = (item: BrowserItem, layout: ItemLayout) => {
  const browser = useBrowser();
  const { isTrash } = useUtils();
  const selected = useItemSelected(item.id);
  const {
    onContextMenu,
    closeContextMenu,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    clickStopPropagation,
    ...contextMenuState
  } = useContextMenu();

  const openMenuAtEvent = useCallback(
    (e: React.MouseEvent) => {
      browser.prepareContextMenu(item.id);
      onContextMenu(e);
    },
    [browser, item.id, onContextMenu]
  );

  /** More button: open the menu under the button. */
  const openMenuFromButton = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      e.preventDefault();
      browser.prepareContextMenu(item.id);
      const rect = e.currentTarget.getBoundingClientRect();
      onContextMenu({
        clientX: rect.left,
        clientY: rect.bottom + 4,
        stopPropagation: () => {},
        preventDefault: () => {},
      });
    },
    [browser, item.id, onContextMenu]
  );

  const onTouchStartWrapped = useCallback(
    (e: React.TouchEvent) => {
      onTouchStart(e, () => browser.prepareContextMenu(item.id));
    },
    [onTouchStart, browser, item.id]
  );

  const canDrag = !isTrash;
  const isFolderTarget = item.kind === "folder" && !isTrash;
  const dropProps = isFolderTarget
    ? browser.dropTargetProps(item.id, item.name)
    : {};
  const dragProps = canDrag ? browser.dragSourceProps(item.id) : {};
  const focused = browser.focusedId === item.id;
  const hasFocusTarget = browser.focusedId !== null;

  const rootProps = {
    "data-browser-item": item.id,
    "data-browser-layout": layout,
    "aria-selected": selected,
    tabIndex: focused || (!hasFocusTarget && selected) ? 0 : -1,
    onPointerDown: browser.onItemPointerDown,
    onClick: (e: React.MouseEvent) => browser.onItemClick(e, item.id),
    onDoubleClick: (e: React.MouseEvent) => browser.onItemDoubleClick(e, item.id),
    onFocus: (e: React.FocusEvent) => {
      if (e.target === e.currentTarget) browser.onItemFocus(item.id);
    },
    onContextMenu: openMenuAtEvent,
    onTouchStart: onTouchStartWrapped,
    onTouchMove,
    onTouchEnd,
    ...dragProps,
    ...dropProps,
  };

  return {
    rootProps,
    selected,
    focused,
    dropTarget: browser.dropTargetId === item.id,
    dragging: browser.draggingIds.includes(item.id),
    openMenuFromButton,
    menu: {
      contextMenuState,
      closeContextMenu,
      clickStopPropagation,
    },
  };
};

/** The existing ContextMenu, mounted the way the items always did. */
export const ItemContextMenu = ({
  item,
  menu,
}: {
  item: BrowserItem;
  menu: ReturnType<typeof useBrowserItem>["menu"];
}) => {
  if (!menu.contextMenuState.selected) return null;
  return (
    <div
      className="browser-menu-mount"
      onClick={menu.clickStopPropagation}
      onDoubleClick={menu.clickStopPropagation}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {item.folder ? (
        <ContextMenu
          folderMode={true}
          quickItemMode={item.folder.parent !== "/"}
          contextSelected={menu.contextMenuState}
          closeContext={menu.closeContextMenu}
          folder={item.folder}
        />
      ) : (
        <ContextMenu
          quickItemMode={!!item.quick}
          contextSelected={menu.contextMenuState}
          closeContext={menu.closeContextMenu}
          file={item.file}
        />
      )}
    </div>
  );
};

export const ItemMoreButton = ({
  item,
  onClick,
  size = "sm",
}: {
  item: BrowserItem;
  onClick: (e: React.MouseEvent<HTMLElement>) => void;
  size?: "sm" | "md";
}) => (
  <IconButton
    icon="more-vert"
    size={size}
    label="More actions"
    aria-label={`More actions for ${item.name}`}
    className="browser-more-button"
    tabIndex={-1}
    onClick={onClick}
    onDoubleClick={(e) => e.stopPropagation()}
  />
);

/** Drive's hover-revealed quick actions (real actions only). */
export const ItemQuickActions = ({ item }: { item: BrowserItem }) => {
  const { actions } = useBrowser();
  const { isTrash } = useUtils();
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  const noDouble = (e: React.MouseEvent) => e.stopPropagation();

  if (isTrash) {
    return (
      <span className="browser-quick-actions" onDoubleClick={noDouble}>
        <IconButton
          icon="restore"
          size="sm"
          label="Restore from trash"
          tabIndex={-1}
          onClick={stop(() => actions.restoreItem(item.file, item.folder))}
        />
        <IconButton
          icon="delete-forever"
          size="sm"
          label="Delete forever"
          tabIndex={-1}
          onClick={stop(() => actions.deleteItem(item.file, item.folder))}
        />
      </span>
    );
  }

  return (
    <span className="browser-quick-actions" onDoubleClick={noDouble}>
      {item.file && (
        <IconButton
          icon="share"
          size="sm"
          label="Share"
          tabIndex={-1}
          onClick={stop(() => actions.openShareItemModal(item.file))}
        />
      )}
      <IconButton
        icon="download"
        size="sm"
        label="Download"
        tabIndex={-1}
        onClick={stop(() => actions.downloadItem(item.file, item.folder))}
      />
      <IconButton
        icon="rename"
        size="sm"
        label="Rename"
        tabIndex={-1}
        onClick={stop(() => actions.renameItem(item.file, item.folder))}
      />
    </span>
  );
};

/** "me" with the user's avatar, for the Owner column. */
export const OwnerMe = () => {
  const email = useAppSelector((state) => state.user.user?.email);
  const name = useAppSelector((state) => state.user.user?.name);
  return (
    <span className="browser-owner">
      <Avatar email={email} name={name} size={24} />
      <span>me</span>
    </span>
  );
};
