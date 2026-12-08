import { useEffect, useMemo } from "react";
import bytes from "bytes";
import dayjs from "dayjs";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { downloadFileAPI } from "../../api/filesAPI";
import { resetPopupSelect } from "../../reducers/selected";
import { useActions } from "../../hooks/actions";
import {
  Button,
  FileTypeIcon,
  IconButton,
  Menu,
  MenuDivider,
  MenuItem,
  showSnackbar,
  useMenu,
} from "../ui";

/**
 * Full-screen "No preview available" overlay for files the app cannot
 * preview. Same conventions as the media viewer: scrim rgba(0,0,0,.85),
 * 64px top bar with white content, Escape / scrim click close it.
 */
const FileInfoPopup = () => {
  const file = useAppSelector((state) => state.selected.popupModal.file)!;
  const dispatch = useAppDispatch();
  const moreMenu = useMenu();
  const { renameItem, trashItem, openMoveItemModal, openShareItemModal } =
    useActions({ quickItemMode: false });

  const trashed = !!file.metadata.trashed;
  const close = () => dispatch(resetPopupSelect());

  const details = useMemo(
    () =>
      `${bytes(file.metadata.size)} · ${dayjs(file.uploadDate).format(
        "MMM D, YYYY",
      )}`,
    [file.metadata.size, file.uploadDate],
  );

  const download = () => {
    downloadFileAPI(file._id);
  };

  const copyName = () => {
    navigator.clipboard.writeText(file.filename);
    showSnackbar("Filename copied");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !moreMenu.open) {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", close);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moreMenu.open]);

  return (
    <div
      className="file-preview"
      role="dialog"
      aria-modal="true"
      aria-label={file.filename}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <header className="file-preview__bar">
        <IconButton
          icon="arrow-back"
          label="Close"
          className="file-preview__icon-button"
          onClick={close}
          autoFocus
        />
        <FileTypeIcon filename={file.filename} size={24} />
        <h1 className="file-preview__name" title={file.filename}>
          {file.filename}
        </h1>
        <div className="file-preview__actions">
          <IconButton
            icon="download"
            label="Download"
            className="file-preview__icon-button"
            onClick={download}
          />
          <IconButton
            ref={moreMenu.anchorRef}
            icon="more-vert"
            label="More actions"
            className="file-preview__icon-button"
            aria-haspopup="menu"
            aria-expanded={moreMenu.open}
            onClick={moreMenu.toggle}
          />
        </div>
      </header>
      <div
        className="file-preview__stage"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className="file-preview__card">
          <FileTypeIcon filename={file.filename} size={64} />
          <h2 className="file-preview__title">No preview available</h2>
          <p className="file-preview__meta">{details}</p>
          <Button variant="filled" icon="download" onClick={download}>
            Download
          </Button>
        </div>
      </div>
      <Menu
        {...moreMenu.props}
        className="dialog-menu"
        placement="bottom-end"
        aria-label="More actions"
      >
        <MenuItem icon="download" onSelect={download}>
          Download
        </MenuItem>
        {!trashed && (
          <MenuItem
            icon="share"
            onSelect={() => {
              close();
              openShareItemModal(file);
            }}
          >
            Share
          </MenuItem>
        )}
        <MenuItem icon="copy" onSelect={copyName}>
          Copy filename
        </MenuItem>
        {!trashed && (
          <>
            <MenuDivider />
            <MenuItem
              icon="rename"
              onSelect={() => {
                close();
                renameItem(file, null);
              }}
            >
              Rename
            </MenuItem>
            <MenuItem
              icon="move"
              onSelect={() => {
                close();
                openMoveItemModal(file, null);
              }}
            >
              Move to
            </MenuItem>
            <MenuItem
              icon="delete"
              onSelect={() => {
                close();
                trashItem(file, null);
              }}
            >
              Move to trash
            </MenuItem>
          </>
        )}
      </Menu>
    </div>
  );
};

export default FileInfoPopup;
