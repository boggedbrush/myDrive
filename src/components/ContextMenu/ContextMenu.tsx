import React, { memo, useEffect, useState } from "react";
import { useClickOutOfBounds, useUtils } from "../../hooks/utils";
import TrashIcon from "../../icons/TrashIcon";
import MultiSelectIcon from "../../icons/MultiSelectIcon";
import RenameIcon from "../../icons/RenameIcon";
import ShareIcon from "../../icons/ShareIcon";
import DownloadIcon from "../../icons/DownloadIcon";
import MoveIcon from "../../icons/MoveIcon";
import RestoreIcon from "../../icons/RestoreIcon";
import { FileInterface } from "../../types/file";
import { useNavigate } from "react-router-dom";
import { useActions } from "../../hooks/actions";
import { FolderInterface } from "../../types/folders";
import classNames from "classnames";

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

const ContextMenuItem = ({
  label,
  icon,
  onClick,
  danger = false,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) => (
  <button
    type="button"
    role="menuitem"
    className={classNames(
      "drive-context-menu__item",
      danger && "drive-context-menu__item--danger"
    )}
    onClick={onClick}
  >
    <span className="drive-context-menu__icon" aria-hidden="true">
      {icon}
    </span>
    <span>{label}</span>
  </button>
);

const ContextMenu: React.FC<ContextMenuProps> = memo((props) => {
  const [fixedCoords, setFixedCoords] = useState({
    X: 0,
    Y: 0,
    set: false,
  });
  const [animate, setAnimate] = useState(false);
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
  const { wrapperRef } = useClickOutOfBounds(closeContext);
  const { isTrash, isMedia } = useUtils();
  const navigate = useNavigate();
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

  useEffect(() => {
    if (!wrapperRef.current) return;

    const modalWidth = wrapperRef.current.clientWidth;
    const modalHeight = wrapperRef.current.clientHeight;

    const { innerWidth: windowWidth, innerHeight: windowHeight } = window;

    let X = contextSelected.X;
    let Y = contextSelected.Y;

    if (X + modalWidth > windowWidth) {
      X = windowWidth - modalWidth - 10;
    }

    if (Y + modalHeight > windowHeight) {
      Y = windowHeight - modalHeight - 10;
    }

    setFixedCoords({
      X,
      Y,
      set: true,
    });
  }, [wrapperRef, contextSelected.X, contextSelected.Y]);

  const onAction = async (
    action:
      | "rename"
      | "trash"
      | "delete"
      | "restore"
      | "move"
      | "share"
      | "download"
      | "multi-select"
  ) => {
    closeContext();
    switch (action) {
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

  useEffect(() => {
    setAnimate(true);
  }, []);

  const showMultiSelect = !parentBarMode;
  const showRename = !isTrash && !isMedia;
  const showShare = !folderMode && !isTrash;
  const showDownload = !isTrash;
  const showMove = !isTrash && !isMedia;
  const showSecondaryGroup = showMultiSelect || showShare || showMove;

  const outterWrapperClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if ((e.target as HTMLDivElement).id !== "context-wrapper") {
      return;
    }
    closeContext();
  };

  return (
    <div
      id="context-wrapper"
      className="w-screen dynamic-height absolute top-0 left-0 right-0 bottom-0 z-50 flex justify-center items-center flex-col"
      onClick={outterWrapperClick}
    >
      <div
        onClick={(event) => {
          event.stopPropagation();
          stopPropagation?.();
        }}
        ref={wrapperRef}
        className={classNames(
          "drive-context-menu",
          {
            "drive-context-menu--hidden": !animate,
            "drive-context-menu--visible": animate,
          }
        )}
        role="menu"
        aria-label="Item actions"
        style={
          fixedCoords.set
            ? {
                left: `${fixedCoords.X}px`,
                top: `${fixedCoords.Y}px`,
              }
            : {}
        }
      >
        {!isTrash && (
          <>
            <div className="drive-context-menu__group">
              {showDownload && (
                <ContextMenuItem
                  label="Download"
                  icon={<DownloadIcon />}
                  onClick={() => onAction("download")}
                />
              )}
              {showRename && (
                <ContextMenuItem
                  label="Rename"
                  icon={<RenameIcon />}
                  onClick={() => onAction("rename")}
                />
              )}
            </div>

            {showSecondaryGroup && (
              <>
                <div className="drive-context-menu__divider" />
                <div className="drive-context-menu__group">
                  {showMultiSelect && (
                    <ContextMenuItem
                      label="Multi-select"
                      icon={<MultiSelectIcon />}
                      onClick={() => onAction("multi-select")}
                    />
                  )}
                  {showShare && (
                    <ContextMenuItem
                      label="Share"
                      icon={<ShareIcon />}
                      onClick={() => onAction("share")}
                    />
                  )}
                  {showMove && (
                    <ContextMenuItem
                      label="Move"
                      icon={<MoveIcon />}
                      onClick={() => onAction("move")}
                    />
                  )}
                </div>
              </>
            )}

            <div className="drive-context-menu__divider" />
            <div className="drive-context-menu__group">
              <ContextMenuItem
                label="Move to trash"
                icon={<TrashIcon />}
                onClick={() => onAction("trash")}
              />
            </div>
          </>
        )}

        {isTrash && (
          <div className="drive-context-menu__group">
            {showMultiSelect && (
              <ContextMenuItem
                label="Multi-select"
                icon={<MultiSelectIcon />}
                onClick={() => onAction("multi-select")}
              />
            )}
            <ContextMenuItem
              label="Restore"
              icon={<RestoreIcon />}
              onClick={() => onAction("restore")}
            />
            <div className="drive-context-menu__divider" />
            <ContextMenuItem
              label="Delete permanently"
              icon={<TrashIcon />}
              danger={true}
              onClick={() => onAction("delete")}
            />
          </div>
        )}
      </div>
    </div>
  );
});

export default ContextMenu;
