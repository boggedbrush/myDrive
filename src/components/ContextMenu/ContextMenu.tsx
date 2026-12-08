import React, { memo, useEffect } from "react";
import { useNavigate } from "react-router";
import { useUtils } from "../../hooks/utils";
import { useActions } from "../../hooks/actions";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import {
  setDetailsOpen,
  setMainSelect,
  setPopupSelect,
} from "../../reducers/selected";
import { toSelectionItem } from "../../hooks/itemMutations";
import { useMultiSelectActions } from "../MultiSelectBar/useMultiSelectActions";
import { FileInterface } from "../../types/file";
import { FolderInterface } from "../../types/folders";
import { Menu, MenuDivider, MenuItem } from "../ui";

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
  | "details";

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
  const { isTrash } = useUtils();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const {
    renameItem,
    trashItem,
    deleteItem,
    restoreItem,
    openMoveItemModal,
    openShareItemModal,
    downloadItem,
  } = useActions({ quickItemMode });
  const multi = useMultiSelectActions();

  const itemId = file?._id || folder?._id || "";
  const itemInSelection = useAppSelector(
    (state) => !!state.selected.multiSelectMap[itemId]
  );
  const multiSelectCount = useAppSelector(
    (state) => state.selected.multiSelectCount
  );
  const popupOpen = useAppSelector((state) => !!state.selected.popupModal.file);

  // Acting on a selection of several items that includes the clicked one.
  const isMultiVariant =
    !parentBarMode && itemInSelection && multiSelectCount > 1;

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
    let done = false;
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
      case "details": {
        const item = toSelectionItem(file, folder, quickItemMode);
        if (item) dispatch(setMainSelect(item));
        dispatch(setDetailsOpen(true));
        break;
      }
      case "rename":
        await renameItem(file, folder);
        break;
      case "trash":
        done = await trashItem(file, folder);
        break;
      case "delete":
        done = await deleteItem(file, folder);
        break;
      case "restore":
        done = await restoreItem(file, folder);
        break;
      case "move":
        openMoveItemModal(file, folder);
        break;
      case "share":
        openShareItemModal(file);
        break;
      case "download":
        downloadItem(file, folder);
        break;
    }

    // The folder being viewed is gone from here: go to its parent.
    if (folder && parentBarMode && done) {
      const parent = folder.parent || "/";
      if (action === "trash") {
        navigate(parent === "/" ? "/my-drive" : `/folder/${parent}`);
      } else {
        navigate(parent === "/" ? "/trash" : `/folder-trash/${parent}`);
      }
    }
  };

  const itemName = file?.filename || folder?.name || "";
  const canMove = !isTrash;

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
        {canMove && <MenuDivider />}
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
        <MenuItem icon="restore" onSelect={() => onAction("restore")}>
          Restore
        </MenuItem>
        <MenuItem icon="delete-forever" onSelect={() => onAction("delete")}>
          Delete forever
        </MenuItem>
      </>
    );
  } else {
    const showOpen = !parentBarMode && !popupOpen;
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
        <MenuItem icon="rename" onSelect={() => onAction("rename")}>
          Rename
        </MenuItem>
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
        {showDetails && <MenuDivider />}
        {showDetails && (
          <MenuItem icon="info" onSelect={() => onAction("details")}>
            {folder ? "Folder information" : "File information"}
          </MenuItem>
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
        minWidth={280}
        initialFocus="menu"
        sheet="touch"
        sheetTitle={isMultiVariant ? `${multiSelectCount} selected` : itemName}
        className="drive-context-menu"
        aria-label="Item actions"
      >
        {content}
      </Menu>
    </div>
  );
});

export default ContextMenu;
