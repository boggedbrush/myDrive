import formatStorageSize from "../../utils/formatStorageSize";
import dayjs from "dayjs";
import { memo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import {
  setDetailsOpen,
  setPopupSelect,
  setShareModal,
} from "../../reducers/selected";
import { useFolder } from "../../hooks/folders";
import { getFolderInfoAPI } from "../../api/foldersAPI";
import getBackendURL from "../../utils/getBackendURL";
import { useUtils } from "../../hooks/utils";
import {
  Button,
  Chip,
  FILE_KIND_LABELS,
  FileTypeIcon,
  getFileKind,
  Icon,
  IconButton,
} from "../ui";
import type { FileKind } from "../ui";
import { FileInterface } from "../../types/file";
import { FolderInterface } from "../../types/folders";

type Selection = {
  file: FileInterface | null;
  folder: FolderInterface | null;
};

const formatDate = (value?: string | Date) =>
  value ? dayjs(value).format("MMM D, YYYY, h:mm A") : "";

const Row = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => (
  <div className="drive-details__row">
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

const LocationChip = ({
  parentId,
  isTrash,
}: {
  parentId: string;
  isTrash: boolean;
}) => {
  const navigate = useNavigate();
  const isRoot = !parentId || parentId === "/";
  const { data: parent } = useQuery({
    queryKey: ["folder", { id: isRoot ? undefined : parentId }],
    queryFn: getFolderInfoAPI,
    enabled: !isRoot,
  });

  const label = isRoot ? (isTrash ? "Trash" : "My Drive") : parent?.name || "...";
  const go = () => {
    if (isRoot) navigate(isTrash ? "/trash" : "/my-drive");
    else navigate(isTrash ? `/folder-trash/${parentId}` : `/folder/${parentId}`);
  };

  return (
    <Chip
      label={label}
      icon={<FileTypeIcon kind="folder" size={18} />}
      onClick={go}
      className="drive-details__location"
    />
  );
};

const pageTitle = (utils: ReturnType<typeof useUtils>) =>
  utils.isHome
    ? "Home"
    : utils.isMyDrive
    ? "My Drive"
    : utils.isRecent
    ? "Recent"
    : utils.isStorage
    ? "Storage"
    : utils.isMedia
    ? "Media"
    : utils.isTrash
    ? "Trash"
    : utils.isSearch
    ? "Search results"
    : "My Drive";

/**
 * Details panel. Shows the primary selected item; with several selected, a
 * count; with nothing selected, the folder being viewed (Drive behaviour), or
 * a hint on pages that are not a folder.
 */
const RightSection = memo(() => {
  const selectedItem = useAppSelector((state) => state.selected.mainSection);
  const selectedCount = useAppSelector(
    (state) => state.selected.multiSelectCount
  );
  const detailsOpen = useAppSelector((state) => state.selected.detailsOpen);
  const dispatch = useAppDispatch();
  const utils = useUtils();
  const { isTrash } = utils;
  const { pathname } = useLocation();
  const isFolderRoute =
    pathname.includes("/folder/") || pathname.includes("/folder-trash/");
  const { data: currentFolder } = useFolder(isFolderRoute && detailsOpen);
  const [failedThumb, setFailedThumb] = useState("");

  let subject: Selection | null = null;
  if (selectedCount === 1 && (selectedItem.file || selectedItem.folder)) {
    subject = { file: selectedItem.file, folder: selectedItem.folder };
  } else if (selectedCount === 0 && isFolderRoute && currentFolder) {
    subject = { file: null, folder: currentFolder };
  }

  // Keep showing the last content while the frame animates closed.
  const last = useRef<{ subject: Selection | null; count: number }>({
    subject: null,
    count: 0,
  });
  if (detailsOpen) last.current = { subject, count: selectedCount };
  const current = last.current.subject;
  const count = last.current.count;

  const close = () => dispatch(setDetailsOpen(false));

  if (!current) {
    const multiple = count > 1;
    return (
      <div className="drive-details-panel">
        <header className="drive-details__header">
          {multiple ? (
            <Icon name="select-all" size={24} />
          ) : (
            <FileTypeIcon kind="folder" size={24} />
          )}
          <h2 className="drive-details__title">
            {multiple ? `${count} items selected` : pageTitle(utils)}
          </h2>
          <IconButton
            icon="close"
            label="Close details"
            onClick={close}
            size="sm"
          />
        </header>
        <div className="drive-details-panel--empty">
          <Icon name={multiple ? "select-all" : "info"} size={48} />
          <p>
            {multiple
              ? "Select a single item to see its details"
              : "Select an item to see the details"}
          </p>
        </div>
      </div>
    );
  }

  const { file, folder } = current;
  const name = file?.filename || folder?.name || "";
  const kind: FileKind = file ? getFileKind(file.filename) : "folder";
  const typeLabel = FILE_KIND_LABELS[kind];
  const itemId = file?._id || folder?._id || "";
  const thumbSrc =
    file?.metadata.hasThumbnail && file.metadata.thumbnailID
      ? `${getBackendURL()}/file-service/thumbnail/${file.metadata.thumbnailID}`
      : "";
  const showThumb = !!thumbSrc && failedThumb !== itemId;
  const linkType = file?.metadata.link ? file.metadata.linkType : undefined;
  const hasLink = !!file?.metadata.link;
  const parentId = file ? file.metadata.parent : folder?.parent || "/";

  const preview = (
    <>
      {showThumb ? (
        <img
          src={thumbSrc}
          alt=""
          className="drive-details__thumb"
          onError={() => setFailedThumb(itemId)}
        />
      ) : (
        <FileTypeIcon kind={kind} size={72} />
      )}
    </>
  );

  return (
    <div className="drive-details-panel">
      <header className="drive-details__header">
        <FileTypeIcon kind={kind} size={24} />
        <h2 className="drive-details__title" title={name}>
          {name}
        </h2>
        <IconButton
          icon="close"
          label="Close details"
          onClick={close}
          size="sm"
        />
      </header>

      <div className="drive-details__body">
        {file && !isTrash ? (
          <button
            type="button"
            className="drive-details__preview drive-details__preview--button"
            aria-label={`Preview ${name}`}
            onClick={() => dispatch(setPopupSelect({ type: "file", file }))}
          >
            {preview}
          </button>
        ) : (
          <div className="drive-details__preview">{preview}</div>
        )}

        <section className="drive-details__section">
          <h3 className="drive-details__heading">Who has access</h3>
          <div className="drive-details__access">
            <span className="drive-details__access-icon">
              <Icon name={hasLink ? "public" : "lock"} size={20} />
            </span>
            <div className="drive-details__access-text">
              <span>{hasLink ? "Anyone with the link" : "Private"}</span>
              <span>
                {hasLink
                  ? linkType === "one"
                    ? "One-time link"
                    : "Public link"
                  : "Only you can access"}
              </span>
            </div>
          </div>
          {file && !isTrash && (
            <Button
              variant="outlined"
              size="sm"
              onClick={() => dispatch(setShareModal(file))}
            >
              Manage access
            </Button>
          )}
        </section>

        <section className="drive-details__section">
          <h3 className="drive-details__heading">
            {folder ? "Folder details" : "File details"}
          </h3>
          <dl className="drive-details__list">
            <Row label="Type">{typeLabel}</Row>
            {file && <Row label="Size">{formatStorageSize(file.length)}</Row>}
            <Row label="Location">
              <LocationChip parentId={parentId} isTrash={isTrash} />
            </Row>
            <Row label="Owner">me</Row>
            <Row label="Modified">
              {formatDate(file ? file.uploadDate : folder?.updatedAt)}
            </Row>
            <Row label="Created">
              {formatDate(file ? file.uploadDate : folder?.createdAt)}
            </Row>
            {file && (
              <Row label="Link">
                {hasLink
                  ? linkType === "one"
                    ? "One-time link"
                    : "Public link"
                  : "None"}
              </Row>
            )}
          </dl>
        </section>
      </div>
    </div>
  );
});

RightSection.displayName = "RightSection";

export default RightSection;
