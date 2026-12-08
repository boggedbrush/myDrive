/**
 * PreviewOverlay - the full-screen preview frame shared by the media viewer
 * (PhotoViewerPopup) and the "No preview available" overlay (FileInfoPopup),
 * so both have the same top bar, actions, menu and details pane.
 *
 * The frame owns: focus (moves in on open, trapped, restored on close),
 * Escape and browser Back to close, the top bar (back, type icon, name,
 * Download / Share / Details / More; on touch widths the first three move
 * into More), the More menu (Rename, Move, Move to trash; Restore and Delete
 * forever for a trashed file) and the details pane. Callers render the stage
 * content as children and anything floating over it (prev / next, zoom) in
 * `overlay`.
 */
import {
  ReactNode,
  RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import classNames from "classnames";
import dayjs from "dayjs";
import { useQuery } from "@tanstack/react-query";
import { FileInterface } from "../../types/file";
import { useActions } from "../../hooks/actions";
import { getFolderInfoAPI } from "../../api/foldersAPI";
import formatStorageSize from "../../utils/formatStorageSize";
import { overlayCovered } from "../../utils/overlay";
import {
  FILE_KIND_LABELS,
  FileTypeIcon,
  getFileKind,
  IconButton,
  Menu,
  MenuDivider,
  MenuItem,
  useMenu,
} from "../ui";

const MOBILE_QUERY = "(max-width: 1099.98px)";

export const useIsMobile = () => {
  const [mobile, setMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches
  );
  useEffect(() => {
    const mql = window.matchMedia(MOBILE_QUERY);
    const handler = () => setMobile(mql.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);
  return mobile;
};

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])';


interface PreviewOverlayProps {
  file: FileInterface;
  onClose: () => void;
  /** Quick-access (Home) item: selection type for the actions. */
  quickItem?: boolean;
  detailsOpen: boolean;
  onDetailsOpenChange: (open: boolean) => void;
  stageRef?: RefObject<HTMLDivElement | null>;
  stageClassName?: string;
  stageProps?: React.HTMLAttributes<HTMLDivElement>;
  children: ReactNode;
  /** Floating controls over the stage (prev / next, zoom). */
  overlay?: ReactNode;
}

const LocationValue = ({ parentId }: { parentId: string }) => {
  const isRoot = !parentId || parentId === "/";
  const { data: parent } = useQuery({
    queryKey: ["folder", { id: isRoot ? undefined : parentId }],
    queryFn: getFolderInfoAPI,
    enabled: !isRoot,
  });
  return <>{isRoot ? "My Drive" : parent?.name || "…"}</>;
};

const PreviewOverlay = ({
  file,
  onClose,
  quickItem,
  detailsOpen,
  onDetailsOpenChange,
  stageRef,
  stageClassName,
  stageProps,
  children,
  overlay,
}: PreviewOverlayProps) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useIsMobile();
  const moreMenu = useMenu();
  const trashed = !!file.metadata.trashed;
  const actions = useActions({ quickItemMode: quickItem });

  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Focus in on open, back to where it was on close.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => rootRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  // Escape and browser Back close the overlay (unless a dialog or menu is on top).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || overlayCovered()) return;
      e.preventDefault();
      closeRef.current();
    };
    const onPopState = () => closeRef.current();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  const onRootKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !rootRef.current) return;
    const nodes = Array.from(
      rootRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)
    ).filter((n) => n.offsetParent !== null);
    if (!nodes.length) {
      e.preventDefault();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === rootRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const download = () => actions.downloadItem(file);
  const share = () => actions.openShareItemModal(file);
  const toggleDetails = () => onDetailsOpenChange(!detailsOpen);
  // Removing the file from view closes the overlay once it has worked.
  const closeAfter = useCallback(
    (run: () => Promise<boolean>) => async () => {
      if (await run()) closeRef.current();
    },
    []
  );

  const kind = file.metadata.isVideo
    ? "video"
    : file.metadata.hasThumbnail
    ? "image"
    : getFileKind(file.filename);
  const linkLabel = file.metadata.link
    ? file.metadata.linkType === "one"
      ? "One-time link"
      : "Anyone with the link"
    : "Private to you";

  return (
    <div
      ref={rootRef}
      className="media-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview of ${file.filename}`}
      tabIndex={-1}
      onKeyDown={onRootKeyDown}
    >
      <header className="media-viewer__bar">
        <IconButton
          icon="arrow-back"
          label="Close"
          className="media-viewer__btn"
          onClick={onClose}
          tooltipPlacement="bottom"
        />
        <FileTypeIcon
          filename={file.filename}
          kind={kind}
          size={24}
          className="media-viewer__type"
        />
        <h2 className="media-viewer__title" title={file.filename}>
          {file.filename}
        </h2>
        <div className="media-viewer__actions">
          {!isMobile && (
            <>
              <IconButton
                icon="download"
                label="Download"
                className="media-viewer__btn"
                onClick={download}
                tooltipPlacement="bottom"
              />
              {!trashed && (
                <IconButton
                  icon="share"
                  label="Share"
                  className="media-viewer__btn"
                  onClick={share}
                  tooltipPlacement="bottom"
                />
              )}
              <IconButton
                icon="info"
                label={detailsOpen ? "Hide details" : "Details"}
                className="media-viewer__btn"
                selected={detailsOpen}
                aria-pressed={detailsOpen}
                onClick={toggleDetails}
                tooltipPlacement="bottom"
              />
            </>
          )}
          <IconButton
            ref={moreMenu.anchorRef}
            icon="more-vert"
            label="More actions"
            className="media-viewer__btn"
            aria-haspopup="menu"
            aria-expanded={moreMenu.open}
            onClick={moreMenu.toggle}
            tooltipPlacement="bottom"
          />
        </div>
      </header>

      <Menu
        {...moreMenu.props}
        placement="bottom-end"
        aria-label="More actions"
        sheet="touch"
        sheetTitle={file.filename}
      >
        {isMobile && (
          <>
            <MenuItem icon="download" onSelect={download}>
              Download
            </MenuItem>
            {!trashed && (
              <MenuItem icon="share" onSelect={share}>
                Share
              </MenuItem>
            )}
            <MenuItem icon="info" onSelect={toggleDetails}>
              {detailsOpen ? "Hide details" : "Details"}
            </MenuItem>
            <MenuDivider />
          </>
        )}
        {trashed ? (
          <>
            <MenuItem
              icon="restore"
              onSelect={closeAfter(() => actions.restoreItem(file))}
            >
              Restore
            </MenuItem>
            <MenuItem
              icon="delete-forever"
              onSelect={closeAfter(() => actions.deleteItem(file))}
            >
              Delete forever
            </MenuItem>
          </>
        ) : (
          <>
            {!isMobile && (
              <MenuItem icon="download" onSelect={download}>
                Download
              </MenuItem>
            )}
            <MenuItem icon="rename" onSelect={() => actions.renameItem(file)}>
              Rename
            </MenuItem>
            <MenuItem icon="move" onSelect={() => actions.openMoveItemModal(file)}>
              Move
            </MenuItem>
            <MenuDivider />
            <MenuItem
              icon="delete"
              onSelect={closeAfter(() => actions.trashItem(file))}
            >
              Move to trash
            </MenuItem>
          </>
        )}
      </Menu>

      <div
        ref={stageRef}
        className={classNames("media-viewer__stage", stageClassName, {
          "media-viewer__stage--details": detailsOpen && !isMobile,
        })}
        {...stageProps}
      >
        {children}
      </div>

      {overlay}

      {detailsOpen && (
        <aside className="media-viewer__details" aria-label="Details">
          <div className="media-viewer__details-head">
            <h3>Details</h3>
            <IconButton
              icon="close"
              label="Close details"
              size="sm"
              onClick={() => onDetailsOpenChange(false)}
            />
          </div>
          <dl>
            <dt>Type</dt>
            <dd>{FILE_KIND_LABELS[getFileKind(file.filename)]}</dd>
            <dt>Size</dt>
            <dd>{formatStorageSize(file.metadata.size ?? file.length)}</dd>
            <dt>Location</dt>
            <dd>
              {trashed ? "Trash" : <LocationValue parentId={file.metadata.parent} />}
            </dd>
            <dt>Owner</dt>
            <dd>me</dd>
            <dt>Uploaded</dt>
            <dd>{dayjs(file.uploadDate).format("MMM D, YYYY, h:mm A")}</dd>
            <dt>Sharing</dt>
            <dd>{linkLabel}</dd>
          </dl>
        </aside>
      )}
    </div>
  );
};

export default PreviewOverlay;
