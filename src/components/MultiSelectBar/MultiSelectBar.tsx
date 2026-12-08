import React, { useCallback, useEffect } from "react";
import { useLocation } from "react-router";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { resetMultiSelect, setMainSelect } from "../../reducers/selected";
import { useUtils } from "../../hooks/utils";
import { useActions } from "../../hooks/actions";
import { IconButton, Menu, MenuItem, useMenu } from "../ui";
import { useMultiSelectActions } from "./useMultiSelectActions";

/**
 * Inline selection toolbar. Fills the width of whatever container it is
 * placed in; below 1100px it pins itself to the top of the screen.
 *
 * Shows for a multi-selection and for a single selected item. Renders null
 * when nothing is selected.
 *
 * Keyboard: the only global key handled here is Escape, which clears the
 * multi-selection (same as before the restyle).
 */
const MultiSelectBar: React.FC = () => {
  const dispatch = useAppDispatch();
  const location = useLocation();
  const multiSelectMode = useAppSelector(
    (state) => state.selected.multiSelectMode
  );
  const multiSelectCount = useAppSelector(
    (state) => state.selected.multiSelectCount
  );
  const mainSection = useAppSelector((state) => state.selected.mainSection);
  const popupOpen = useAppSelector((state) => !!state.selected.popupModal.file);
  const { isTrash, isMedia } = useUtils();
  const multi = useMultiSelectActions();
  const actions = useActions({});
  const moreMenu = useMenu();

  const closeMultiSelect = useCallback(() => {
    dispatch(resetMultiSelect());
  }, [dispatch]);

  useEffect(() => {
    closeMultiSelect();
  }, [location.pathname, closeMultiSelect]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Esc") {
        closeMultiSelect();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [closeMultiSelect]);

  const singleMode =
    !multiSelectMode &&
    mainSection.id !== "" &&
    (!!mainSection.file || !!mainSection.folder);

  if (!multiSelectMode && !singleMode) return null;

  const file = singleMode ? mainSection.file : null;
  const folder = singleMode ? mainSection.folder : null;
  const count = singleMode ? 1 : multiSelectCount;
  const canMove = !isTrash && !isMedia;

  const clear = () => {
    if (multiSelectMode) closeMultiSelect();
    else
      dispatch(setMainSelect({ type: "", id: "", file: null, folder: null }));
  };

  const download = singleMode
    ? () => actions.downloadItem(file, folder)
    : multi.downloadItems;
  const move = singleMode
    ? () => actions.openMoveItemModal(file, folder)
    : multi.moveItems;
  const trash = singleMode
    ? () => actions.trashItem(file, folder)
    : multi.trashItems;
  const restore = singleMode
    ? () => actions.restoreItem(file, folder)
    : multi.restoreItems;
  const remove = singleMode
    ? () => actions.deleteItem(file, folder)
    : multi.deleteItems;

  const showOverflow = singleMode && !isTrash && (!isMedia || !popupOpen);

  return (
    <div
      className="drive-selection-bar"
      role="toolbar"
      aria-label="Selection actions"
    >
      <IconButton icon="close" label="Clear selection" onClick={clear} />
      <span className="drive-selection-bar__count" aria-live="polite">
        {count} selected
      </span>
      <div className="drive-selection-bar__actions">
        {!isTrash && (
          <>
            {singleMode && !!file && (
              <IconButton
                icon="share"
                label="Share"
                onClick={() => actions.openShareItemModal(file)}
              />
            )}
            <IconButton icon="download" label="Download" onClick={download} />
            {canMove && (
              <IconButton icon="move" label="Move" onClick={move} />
            )}
            <IconButton icon="delete" label="Move to trash" onClick={trash} />
          </>
        )}
        {isTrash && (
          <>
            <IconButton icon="restore" label="Restore" onClick={restore} />
            <IconButton
              icon="delete-forever"
              label="Delete forever"
              onClick={remove}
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
            >
              {!isMedia && (
                <MenuItem
                  icon="rename"
                  onSelect={() => actions.renameItem(file, folder)}
                >
                  Rename
                </MenuItem>
              )}
              {!popupOpen && (
                <MenuItem
                  icon="select-all"
                  onSelect={() => actions.selectItemMultiSelect(file, folder)}
                >
                  Multi-select
                </MenuItem>
              )}
            </Menu>
          </>
        )}
      </div>
    </div>
  );
};

export default MultiSelectBar;
