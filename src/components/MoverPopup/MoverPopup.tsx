import { useEffect, useMemo, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { useFolder, useFolders, useMoveFolders } from "../../hooks/folders";
import { FolderInterface } from "../../types/folders";
import { resetMoveModal } from "../../reducers/selected";
import debounce from "lodash/debounce";
import classNames from "classnames";
import { useParams } from "react-router";
import {
  Button,
  CircularProgress,
  Dialog,
  FileTypeIcon,
  Icon,
  IconButton,
  TextField,
} from "../ui";
import { toast } from "react-toastify";
import { moveFileAPI, moveMultiAPI } from "../../api/filesAPI";
import { useFiles } from "../../hooks/files";
import { moveFolderAPI } from "../../api/foldersAPI";

const MoverPopup = () => {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [parent, setParent] = useState<FolderInterface | null>(null);
  const [parentList, setParentList] = useState<FolderInterface[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<FolderInterface | null>(
    null
  );
  const multiSelectMode = useAppSelector(
    (state) => state.selected.multiSelectMode
  );
  const multiSelectMap = useAppSelector(
    (state) => state.selected.multiSelectMap
  );
  const [isLoadingMove, setIsLoadingMove] = useState(false);
  const file = useAppSelector((state) => state.selected.moveModal.file);
  const folder = useAppSelector((state) => state.selected.moveModal.folder);
  const dispatch = useAppDispatch();
  const { refetch: refetchFiles } = useFiles(false);
  const { refetch: refetchFolders } = useFolders(false);
  const params = useParams();
  const { data: currentFolder } = useFolder(!!params.id);

  const foldersToMove = useAppSelector((state) => {
    if (state.selected.multiSelectMode) {
      return Object.keys(state.selected.multiSelectMap);
    } else {
      return [state.selected.mainSection.id];
    }
  });

  const { data: folderList, isLoading: isLoadingFolders } = useMoveFolders(
    parent?._id || "/",
    debouncedSearch,
    foldersToMove
  );

  const debouncedSetSearchText = useMemo(
    () => debounce(setDebouncedSearch, 500),
    []
  );

  useEffect(() => {
    debouncedSetSearchText(search);
    return () => {
      debouncedSetSearchText.cancel();
    };
  }, [search, debouncedSetSearchText]);

  const drillInto = (folder: FolderInterface) => {
    setSearch("");
    setDebouncedSearch("");
    setParentList([...parentList, folder]);
    setParent(folder);
    setSelectedFolder(null);
  };

  const onFolderClick = (folder: FolderInterface) => {
    setSelectedFolder((current) => (current?._id === folder._id ? null : folder));
  };

  const onBackClick = () => {
    if (!parent) return;
    setSearch("");
    setDebouncedSearch("");
    const newParentList = parentList.slice(0, parentList.length - 1);
    if (newParentList.length === 0) {
      setParent(null);
      setParentList([]);
    } else {
      setParentList(newParentList);
      setParent(newParentList[newParentList.length - 1]);
    }
  };

  const onHomeClick = () => {
    setSearch("");
    setDebouncedSearch("");
    setParent(null);
    setParentList([]);
    setSelectedFolder(null);
  };

  const onMoveClick = async () => {
    setIsLoadingMove(true);
    const moveTo = selectedFolder?._id
      ? selectedFolder?._id
      : parent?._id || "/";
    try {
      if (multiSelectMode) {
        const itemsToMove = Object.values(multiSelectMap);
        await toast.promise(moveMultiAPI(itemsToMove, moveTo), {
          pending: "Moving items...",
          success: "Items Moved",
          error: "Error Moving Items",
        });
        refetchFiles();
        refetchFolders();
        dispatch(resetMoveModal());
      } else if (file) {
        await toast.promise(moveFileAPI(file._id, moveTo), {
          pending: "Moving File...",
          success: "File Moved",
          error: "Error Moving File",
        });
        refetchFiles();
        dispatch(resetMoveModal());
      } else if (folder) {
        await toast.promise(moveFolderAPI(folder._id, moveTo), {
          pending: "Moving Folder...",
          success: "Folder Moved",
          error: "Error Moving Folder",
        });
        refetchFolders();
        dispatch(resetMoveModal());
      }
    } catch (e) {
      console.log("move error", e);
    } finally {
      setIsLoadingMove(false);
    }
  };

  const closeModal = () => {
    dispatch(resetMoveModal());
  };

  const itemCount = multiSelectMode ? Object.keys(multiSelectMap).length : 1;
  const itemName = file?.filename || folder?.name || "";
  const title =
    multiSelectMode && itemCount !== 1
      ? `Move ${itemCount} items`
      : `Move \u201c${itemName}\u201d`;

  const currentParentId = multiSelectMode
    ? params.id || "/"
    : file?.metadata.parent || folder?.parent || params.id || "/";
  const destinationId = selectedFolder?._id || parent?._id || "/";
  const destinationName = selectedFolder?.name || parent?.name || "My Drive";
  const currentLocationName =
    currentParentId === "/" ? "My Drive" : currentFolder?.name;
  const canMove = destinationId !== currentParentId && !isLoadingMove;

  return (
    <Dialog
      open
      size="md"
      className="mover-dialog"
      onClose={closeModal}
      title={title}
      actions={
        <>
          <span className="mover-dialog__destination">
            {canMove && (
              <>
                <Icon name="move" size={18} />
                <span>{destinationName}</span>
              </>
            )}
          </span>
          <Button variant="text" onClick={closeModal}>
            Cancel
          </Button>
          <Button variant="filled" onClick={onMoveClick} disabled={!canMove}>
            Move
          </Button>
        </>
      }
    >
      {currentLocationName && (
        <div className="mover-dialog__current">
          <span>Current location:</span>
          <FileTypeIcon kind="folder" size={18} />
          <strong>{currentLocationName}</strong>
        </div>
      )}
      {!multiSelectMode && (
        <TextField
          label="Search folders"
          leadingIcon="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoComplete="off"
          containerClassName="mover-dialog__search"
        />
      )}
      <div className="mover-dialog__nav">
        {parent ? (
          <IconButton
            icon="arrow-back"
            label="Back"
            size="sm"
            onClick={onBackClick}
          />
        ) : (
          <Icon name="my-drive" size={20} className="mover-dialog__nav-icon" />
        )}
        <span className="mover-dialog__nav-title">
          {parent ? parent.name : "My Drive"}
        </span>
        {parent && (
          <IconButton
            icon="home"
            label="My Drive"
            size="sm"
            onClick={onHomeClick}
          />
        )}
      </div>
      <div className="mover-dialog__list" role="listbox" aria-label="Folders">
        {isLoadingFolders ? (
          <div className="mover-dialog__empty">
            <CircularProgress size={32} />
          </div>
        ) : folderList && folderList.length > 0 ? (
          folderList.map((item: FolderInterface) => (
            <div
              key={item._id}
              role="option"
              aria-selected={selectedFolder?._id === item._id}
              tabIndex={0}
              className={classNames("mover-dialog__item", {
                "mover-dialog__item--selected": selectedFolder?._id === item._id,
              })}
              onClick={() => onFolderClick(item)}
              onDoubleClick={() => drillInto(item)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onFolderClick(item);
                } else if (e.key === "ArrowRight") {
                  drillInto(item);
                }
              }}
            >
              <FileTypeIcon kind="folder" size={24} />
              <span className="mover-dialog__item-name">{item.name}</span>
              <IconButton
                icon="chevron-right"
                label={`Open ${item.name}`}
                size="sm"
                className="mover-dialog__item-open"
                tooltip={false}
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  drillInto(item);
                }}
              />
            </div>
          ))
        ) : (
          <div className="mover-dialog__empty">
            {debouncedSearch ? "No matching folders" : "No folders"}
          </div>
        )}
      </div>
    </Dialog>
  );
};

export default MoverPopup;
