import { useEffect, useMemo, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { useMoveFolders } from "../../hooks/folders";
import { useQueries, useQuery } from "@tanstack/react-query";
import { getFolderInfoAPI } from "../../api/foldersAPI";
import { FolderInterface } from "../../types/folders";
import { resetMoveModal } from "../../reducers/selected";
import debounce from "../../utils/debounce";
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
import { toSelectionItem, useItemMutations } from "../../hooks/itemMutations";
import { SelectionItem } from "../../reducers/selected";

const MoverPopup = () => {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  // Folders from My Drive down to the one being browsed. Null until the
  // starting location is known; once the user navigates it overrides the
  // starting chain.
  const [navigatedPath, setNavigatedPath] = useState<FolderInterface[] | null>(
    null,
  );
  const [selectedFolder, setSelectedFolder] = useState<FolderInterface | null>(
    null,
  );
  const multiSelectMode = useAppSelector(
    (state) => state.selected.moveModal.type === "multi-select",
  );
  const multiSelectMap = useAppSelector(
    (state) => state.selected.multiSelectMap,
  );
  const [isLoadingMove, setIsLoadingMove] = useState(false);
  const file = useAppSelector((state) => state.selected.moveModal.file);
  const folder = useAppSelector((state) => state.selected.moveModal.folder);
  const dispatch = useAppDispatch();
  const mutations = useItemMutations();
  const params = useParams();

  // Ids excluded from the destination list (an item cannot go into itself).
  const foldersToMove = useMemo(
    () =>
      multiSelectMode
        ? Object.keys(multiSelectMap)
        : [folder?._id || file?._id || ""],
    [multiSelectMode, multiSelectMap, folder, file],
  );

  // The item's current parent (or the selection's, when they all share one).
  // The dialog opens there, like Drive, with that location shown.
  const parentIds = multiSelectMode
    ? Array.from(
        new Set(
          Object.values(multiSelectMap).map((item) =>
            item.folder
              ? item.folder.parent
              : item.file?.metadata.parent || "/",
          ),
        ),
      )
    : [file?.metadata.parent || folder?.parent || params.id || "/"];
  // Only meaningful when every item comes from the same folder.
  const currentParentId = parentIds.length === 1 ? parentIds[0] : null;
  const startId =
    currentParentId && currentParentId !== "/" ? currentParentId : null;

  const { data: currentFolder, isError: currentFolderFailed } = useQuery({
    queryKey: ["folder", { id: startId || undefined }],
    queryFn: getFolderInfoAPI,
    enabled: !!startId,
  });
  const ancestorIds = (
    (currentFolder as FolderInterface | null | undefined)?.parentList || []
  ).filter((id) => id && id !== "/");
  const ancestorQueries = useQueries({
    queries: ancestorIds.map((id) => ({
      queryKey: ["folder", { id }] as [string, { id: string }],
      queryFn: getFolderInfoAPI,
      staleTime: 60_000,
    })),
  });

  const startPath = useMemo<FolderInterface[] | null>(() => {
    if (!startId) return [];
    if (currentFolderFailed) return [];
    const info = currentFolder as FolderInterface | null | undefined;
    if (!info) return null;
    if (ancestorQueries.some((query) => query.isPending)) return null;
    const ancestors = ancestorQueries
      .map((query) => query.data as FolderInterface | null | undefined)
      .filter((item): item is FolderInterface => !!item);
    // A missing ancestor would make the chain lie; start at the folder alone.
    return ancestors.length === ancestorIds.length
      ? [...ancestors, info]
      : [info];
  }, [startId, currentFolderFailed, currentFolder, ancestorQueries, ancestorIds.length]);

  const path = navigatedPath ?? startPath;
  const parent = path && path.length ? path[path.length - 1] : null;

  const { data: folderList, isLoading: isLoadingFolders } = useMoveFolders(
    parent?._id || "/",
    debouncedSearch,
    foldersToMove,
    path !== null,
  );

  const debouncedSetSearchText = useMemo(
    () => debounce(setDebouncedSearch, 500),
    [],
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
    setNavigatedPath([...(path ?? []), folder]);
    setSelectedFolder(null);
  };

  const onFolderClick = (folder: FolderInterface) => {
    setSelectedFolder((current) =>
      current?._id === folder._id ? null : folder,
    );
  };

  const onBackClick = () => {
    if (!path || path.length === 0) return;
    setSearch("");
    setDebouncedSearch("");
    setNavigatedPath(path.slice(0, -1));
    setSelectedFolder(null);
  };

  const onHomeClick = () => {
    setSearch("");
    setDebouncedSearch("");
    setNavigatedPath([]);
    setSelectedFolder(null);
  };

  const onMoveClick = async () => {
    setIsLoadingMove(true);
    const moveTo = selectedFolder?._id || parent?._id || "/";
    const moveToName = selectedFolder?.name || parent?.name || "My Drive";
    const items = multiSelectMode
      ? Object.values(multiSelectMap)
      : [toSelectionItem(file, folder)].filter(
          (item): item is SelectionItem => !!item,
        );
    try {
      const moved = await mutations.move(items, moveTo, moveToName);
      if (moved) dispatch(resetMoveModal());
    } finally {
      setIsLoadingMove(false);
    }
  };

  const closeModal = () => {
    dispatch(resetMoveModal());
  };

  const itemCount = multiSelectMode ? Object.keys(multiSelectMap).length : 1;
  const single =
    multiSelectMode && itemCount === 1
      ? Object.values(multiSelectMap)[0]
      : null;
  const itemName =
    file?.filename ||
    folder?.name ||
    single?.file?.filename ||
    single?.folder?.name ||
    "";
  const title =
    multiSelectMode && itemCount !== 1
      ? `Move ${itemCount} items`
      : `Move \u201c${itemName}\u201d`;

  const destinationId = selectedFolder?._id || parent?._id || "/";
  const destinationName = selectedFolder?.name || parent?.name || "My Drive";
  const currentLocationName =
    currentParentId === "/"
      ? "My Drive"
      : (currentFolder as FolderInterface | null | undefined)?.name;
  const canMove =
    path !== null && destinationId !== currentParentId && !isLoadingMove;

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
        {path === null || isLoadingFolders ? (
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
                "mover-dialog__item--selected":
                  selectedFolder?._id === item._id,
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
