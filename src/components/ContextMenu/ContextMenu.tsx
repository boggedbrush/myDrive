import React, { memo, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import classNames from "classnames";
import { useUtils } from "../../hooks/utils";
import { useActions } from "../../hooks/actions";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { setMainSelect, setPopupSelect } from "../../reducers/selected";
import { useMultiSelectActions } from "../MultiSelectBar/useMultiSelectActions";
import { FileInterface } from "../../types/file";
import { FolderInterface } from "../../types/folders";
import { Menu, MenuDivider, MenuItem, MenuLabel } from "../ui";

export interface ContextMenuProps {
  closeContext: () => void;
  contextSelected: {
    selected: boolean;
    X: number;
    Y: number;
  };
  folderMode?: boolean;
  quickItemMode?: boolean;
  parentBarMode?: boolean;
  file?: FileInterface | null;
  folder?: FolderInterface | null;
  stopPropagation?: () => void;
}

type Action =
  | "open"
  | "rename"
  | "trash"
  | "delete"
  | "restore"
  | "move"
  | "share"
  | "download"
  | "details"
  | "multi-select";

const SHEET_QUERY = "(max-width: 1099.98px)";

/** True below the desktop breakpoint, where the menu becomes a bottom sheet. */
const useSheetMode = () => {
  const [sheet, setSheet] = useState(
    () => typeof window !== "undefined" && window.matchMedia(SHEET_QUERY).matches
  );
  useEffect(() => {
    const query = window.matchMedia(SHEET_QUERY);
    const onChange = () => setSheet(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return sheet;
};

const ContextMenu: React.FC<ContextMenuProps> = memo((props) => {
  const {
    closeContext,
    contextSelected,
    folderMode,
    file,
    quickItemMode,
    stopPropagation,
    folder,
    parentBarMode,
  } = props;
  const { isTrash, isMedia } = useUtils();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const sheet = useSheetMode();
  const {
    renameItem,
    trashItem,
    deleteItem,
    restoreItem,
    openMoveItemModal,
    openShareItemModal,
    downloadItem,
    selectItemMultiSelect,
  } = useActions({ quickItemMode });
  const multi = useMultiSelectActions();

  const multiSelectMap = useAppSelector(
    (state) => state.selected.multiSelectMap
  );
  const multiSelectMode = useAppSelector(
    (state) => state.selected.multiSelectMode
  );
  const multiSelectCount = useAppSelector(
    (state) => state.selected.multiSelectCount
  );
  const popupOpen = useAppSelector((state) => !!state.selected.popupModal.file);

  const itemId = file?._id || folder?._id || "";
  const isMultiVariant =
    multiSelectMode && !parentBarMode && !!multiSelectMap[itemId];

  // Close on scroll anywhere outside the menu (the primitive would otherwise
  // keep it attached to the pointer position).
  useEffect(() => {
    const onScroll = (e: Event) => {
      const target = e.target as Element | null;
      if (target?.closest?.(".ui-menu")) return;
      closeContext();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("wheel", closeContext, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("wheel", closeContext);
    };
  }, [closeContext]);

  const onAction = async (action: Action) => {
    closeContext();
    switch (action) {
      case "open":
        if (folder) {
          navigate(
            isTrash ? `/folder-trash/${folder._id}` : `/folder/${folder._id}`
          );
        } else if (file) {
          dispatch(
            setPopupSelect({
              type: quickItemMode ? "quick-item" : "file",
              file,
            })
          );
        }
        break;
      case "details":
        if (folder) {
          dispatch(
            setMainSelect({ type: "folder", id: folder._id, file: null, folder })
          );
        } else if (file) {
          dispatch(
            setMainSelect({
              type: quickItemMode ? "quick-item" : "file",
              id: file._id,
              file,
              folder: null,
            })
          );
        }
        break;
      case "rename":
        await renameItem(file, folder);
        break;
      case "trash":
        await trashItem(file, folder);
        break;
      case "delete":
        await deleteItem(file, folder);
        break;
      case "restore":
        await restoreItem(file, folder);
        break;
      case "move":
        await openMoveItemModal(file, folder);
        break;
      case "share":
        openShareItemModal(file);
        break;
      case "download":
        downloadItem(file, folder);
        break;
      case "multi-select":
        selectItemMultiSelect(file, folder);
    }

    if (
      folder &&
      parentBarMode &&
      ["trash", "delete", "restore"].includes(action)
    ) {
      if (folder.parent === "/") {
        navigate("/trash");
      } else {
        navigate(`/folder-trash/${folder.parent}`);
      }
    }
  };

  const itemName = file?.filename || folder?.name || "";
  const canMove = !isTrash && !isMedia;

  let content: React.ReactNode;

  if (isMultiVariant) {
    content = isTrash ? (
      <>
        <MenuItem icon="restore" onSelect={multi.restoreItems}>
          Restore
        </MenuItem>
        <MenuItem icon="delete-forever" onSelect={multi.deleteItems}>
          Delete forever
        </MenuItem>
      </>
    ) : (
      <>
        <MenuItem icon="download" onSelect={multi.downloadItems}>
          Download
        </MenuItem>
        {canMove && (
          <MenuItem icon="move" onSelect={multi.moveItems}>
            Move
          </MenuItem>
        )}
        <MenuDivider />
        <MenuItem icon="delete" onSelect={multi.trashItems}>
          Move to trash
        </MenuItem>
      </>
    );
  } else if (isTrash) {
    content = (
      <>
        {!parentBarMode && (
          <>
            <MenuItem icon="select-all" onSelect={() => onAction("multi-select")}>
              Multi-select
            </MenuItem>
            <MenuDivider />
          </>
        )}
        <MenuItem icon="restore" onSelect={() => onAction("restore")}>
          Restore
        </MenuItem>
        <MenuItem icon="delete-forever" onSelect={() => onAction("delete")}>
          Delete forever
        </MenuItem>
      </>
    );
  } else {
    const showOpen = !parentBarMode && !popupOpen && !isMedia;
    const showDetails = !parentBarMode && !popupOpen;
    const showShare = !folderMode && !!file;
    content = (
      <>
        {showOpen && (
          <>
            <MenuItem
              icon={folder ? "folder-open" : "visibility"}
              onSelect={() => onAction("open")}
            >
              {folder ? "Open" : "Preview"}
            </MenuItem>
            <MenuDivider />
          </>
        )}
        <MenuItem icon="download" onSelect={() => onAction("download")}>
          Download
        </MenuItem>
        {!isMedia && (
          <MenuItem icon="rename" onSelect={() => onAction("rename")}>
            Rename
          </MenuItem>
        )}
        {(showShare || canMove) && <MenuDivider />}
        {showShare && (
          <MenuItem icon="share" onSelect={() => onAction("share")}>
            Share
          </MenuItem>
        )}
        {canMove && (
          <MenuItem icon="move" onSelect={() => onAction("move")}>
            Move
          </MenuItem>
        )}
        {(showDetails || !parentBarMode) && <MenuDivider />}
        {showDetails && (
          <MenuItem icon="info" onSelect={() => onAction("details")}>
            {folder ? "Folder information" : "File information"}
          </MenuItem>
        )}
        {!parentBarMode && (
          <>
            <MenuItem
              icon="select-all"
              onSelect={() => onAction("multi-select")}
            >
              Multi-select
            </MenuItem>
          </>
        )}
        <MenuDivider />
        <MenuItem icon="delete" onSelect={() => onAction("trash")}>
          Move to trash
        </MenuItem>
      </>
    );
  }

  if (!contextSelected.selected) return null;

  return (
    <>
      {sheet &&
        createPortal(
          <div className="drive-context-scrim" aria-hidden="true" />,
          document.body
        )}
      <div
        className="drive-context-host"
        onClick={(e) => {
          e.stopPropagation();
          stopPropagation?.();
        }}
      >
        <Menu
          open
          onClose={closeContext}
          anchorPoint={{ x: contextSelected.X, y: contextSelected.Y }}
          minWidth={sheet ? undefined : 280}
          initialFocus="menu"
          className={classNames("drive-context-menu", {
            "drive-context-menu--sheet": sheet,
          })}
          aria-label="Item actions"
        >
          {sheet && (
            <MenuLabel className="drive-context-menu__title">
              {isMultiVariant ? `${multiSelectCount} selected` : itemName}
            </MenuLabel>
          )}
          {content}
        </Menu>
      </div>
    </>
  );
});

export default ContextMenu;
