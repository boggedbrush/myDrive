import React, { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { setDetailsOpen } from "../../reducers/selected";
import { useUtils } from "../../hooks/utils";
import { useActions } from "../../hooks/actions";
import { IconButton, Menu, MenuItem, useMenu } from "../ui";
import { useMultiSelectActions } from "./useMultiSelectActions";
import { overlayCovered } from "../../utils/overlay";

/**
 * Selection toolbar (Drive's "N selected" bar). Shows whenever at least one
 * item is selected; renders null otherwise.
 *
 * One item: Share (files), Download, Move, Move to trash, and a More menu
 * with Rename and details. Several items: the bulk actions. In Trash:
 * Restore and Delete forever.
 *
 * Escape clears the selection unless a dialog, menu or viewer has it.
 */
const MultiSelectBar: React.FC = () => {
  const dispatch = useAppDispatch();
  const count = useAppSelector((state) => state.selected.multiSelectCount);
  const mainSection = useAppSelector((state) => state.selected.mainSection);
  const overlayOpen = useAppSelector(
    (state) =>
      !!state.selected.popupModal.file ||
      !!state.selected.shareModal.file ||
      !!state.selected.moveModal.type
  );
  const { isTrash } = useUtils();
  const multi = useMultiSelectActions();
  const actions = useActions({});
  const moreMenu = useMenu();

  useEffect(() => {
    if (!count || overlayOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[role='dialog'], [role='menu'], input, textarea"))
        return;
      if (overlayCovered()) return;
      multi.clearSelection();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [count, overlayOpen, multi]);

  if (!count) return null;

  const single = count === 1;
  const file = single ? mainSection.file : null;
  const folder = single ? mainSection.folder : null;
  const canMove = !isTrash;
  const showOverflow = single && !isTrash;

  return (
    <div
      className="drive-selection-bar"
      role="toolbar"
      aria-label="Selection actions"
    >
      <IconButton
        icon="close"
        label="Clear selection"
        onClick={multi.clearSelection}
      />
      <span className="drive-selection-bar__count" aria-live="polite">
        {count} selected
      </span>
      <div className="drive-selection-bar__actions">
        {!isTrash && (
          <>
            {single && !!file && (
              <IconButton
                icon="share"
                label="Share"
                onClick={() => actions.openShareItemModal(file)}
              />
            )}
            <IconButton
              icon="download"
              label="Download"
              onClick={multi.downloadItems}
            />
            {canMove && (
              <IconButton icon="move" label="Move" onClick={multi.moveItems} />
            )}
            <IconButton
              icon="delete"
              label="Move to trash"
              onClick={multi.trashItems}
            />
          </>
        )}
        {isTrash && (
          <>
            <IconButton
              icon="restore"
              label="Restore from trash"
              onClick={multi.restoreItems}
            />
            <IconButton
              icon="delete-forever"
              label="Delete forever"
              onClick={multi.deleteItems}
            />
          </>
        )}
        {showOverflow && (
          <>
            <IconButton
              ref={moreMenu.anchorRef}
              icon="more-vert"
              label="More actions"
              aria-haspopup="menu"
              aria-expanded={moreMenu.open}
              onClick={moreMenu.toggle}
            />
            <Menu
              {...moreMenu.props}
              placement="bottom-end"
              aria-label="More actions"
              sheet="touch"
              sheetTitle={file?.filename || folder?.name}
            >
              <MenuItem
                icon="rename"
                onSelect={() => actions.renameItem(file, folder)}
              >
                Rename
              </MenuItem>
              <MenuItem
                icon="info"
                onSelect={() => dispatch(setDetailsOpen(true))}
              >
                {folder ? "Folder information" : "File information"}
              </MenuItem>
            </Menu>
          </>
        )}
      </div>
    </div>
  );
};

export default MultiSelectBar;
