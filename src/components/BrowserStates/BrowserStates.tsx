/**
 * BrowserStates - empty states (own simple illustrations), skeleton loading,
 * error state and the desktop-upload drop overlay for the file browser.
 */
import classNames from "classnames";
import { Button, Icon, Skeleton } from "../ui";

export type EmptyKind =
  | "folder"
  | "my-drive"
  | "home"
  | "trash"
  | "search"
  | "recent"
  | "storage"
  | "filtered";

/* ---------- Illustrations (drawn with theme tokens) ---------- */

const IllustrationFrame = ({ children }: { children: React.ReactNode }) => (
  <svg
    className="browser-empty__art"
    viewBox="0 0 240 180"
    width="240"
    height="180"
    aria-hidden="true"
  >
    <ellipse cx="120" cy="160" rx="92" ry="10" className="art-shadow" />
    {children}
  </svg>
);

const FolderArt = () => (
  <IllustrationFrame>
    <rect x="44" y="40" width="152" height="108" rx="14" className="art-panel" />
    <path
      d="M58 62a10 10 0 0 1 10-10h34l10 12h60a10 10 0 0 1 10 10v58a10 10 0 0 1-10 10H68a10 10 0 0 1-10-10Z"
      className="art-folder"
    />
    <rect x="54" y="48" width="132" height="92" rx="12" className="art-dash" />
    <circle cx="120" cy="104" r="22" className="art-accent" />
    <path d="M120 116v-22m-9 9 9-9 9 9" className="art-arrow" />
  </IllustrationFrame>
);

const TrashArt = () => (
  <IllustrationFrame>
    <rect x="80" y="54" width="80" height="94" rx="10" className="art-panel" />
    <rect x="70" y="40" width="100" height="14" rx="7" className="art-folder" />
    <rect x="108" y="30" width="24" height="12" rx="5" className="art-folder" />
    <path d="M102 74v56M120 74v56M138 74v56" className="art-line" />
    <circle cx="176" cy="44" r="12" className="art-accent" />
    <path d="M171 44l4 4 7-8" className="art-arrow" />
  </IllustrationFrame>
);

const SearchArt = () => (
  <IllustrationFrame>
    <rect x="46" y="46" width="112" height="96" rx="12" className="art-panel" />
    <path d="M62 70h64M62 88h80M62 106h52" className="art-line" />
    <circle cx="150" cy="104" r="28" className="art-lens" />
    <path d="M170 124l22 22" className="art-handle" />
  </IllustrationFrame>
);

const RecentArt = () => (
  <IllustrationFrame>
    <circle cx="120" cy="92" r="56" className="art-panel" />
    <circle cx="120" cy="92" r="44" className="art-lens" />
    <path d="M120 66v28l18 12" className="art-handle" />
  </IllustrationFrame>
);

const HomeArt = () => (
  <IllustrationFrame>
    <rect x="40" y="60" width="72" height="88" rx="10" className="art-panel" />
    <rect x="128" y="44" width="72" height="104" rx="10" className="art-panel" />
    <path
      d="M52 78a6 6 0 0 1 6-6h18l6 7h18a6 6 0 0 1 6 6v20a6 6 0 0 1-6 6H58a6 6 0 0 1-6-6Z"
      className="art-folder"
    />
    <path d="M142 66h44M142 82h36M142 98h44M142 114h28" className="art-line" />
    <circle cx="120" cy="40" r="14" className="art-accent" />
    <path d="M120 47v-14m-6 6 6-6 6 6" className="art-arrow" />
  </IllustrationFrame>
);

const EMPTY_COPY: Record<EmptyKind, { title: string; body: string }> = {
  folder: { title: "This folder is empty", body: "Drag files here or use the “New” button to add files." },
  "my-drive": {
    title: "A place for all of your files",
    body: "Drag your files and folders here or use the “New” button to upload.",
  },
  home: {
    title: "Welcome to myDrive, the home for all your files",
    body: "Use the “New” button to upload files or create a folder.",
  },
  trash: {
    title: "Nothing in trash",
    body: "Move items you don’t need to trash. Items in trash may be deleted automatically, depending on the server’s settings.",
  },
  search: {
    title: "No results",
    body: "None of your files or folders matched this search. Try different keywords.",
  },
  recent: {
    title: "No recent files",
    body: "Files you upload will show up here.",
  },
  storage: {
    title: "No files are using storage",
    body: "Files you upload to myDrive will be listed here, largest first.",
  },
  filtered: {
    title: "No matching items",
    body: "Nothing here matches this filter.",
  },
};

export const BrowserEmpty = ({
  kind,
  onClearFilter,
}: {
  kind: EmptyKind;
  onClearFilter?: () => void;
}) => {
  const copy = EMPTY_COPY[kind];
  const art =
    kind === "trash" ? (
      <TrashArt />
    ) : kind === "search" || kind === "filtered" ? (
      <SearchArt />
    ) : kind === "recent" || kind === "storage" ? (
      <RecentArt />
    ) : kind === "home" ? (
      <HomeArt />
    ) : (
      <FolderArt />
    );
  return (
    <div className={classNames("browser-empty", `browser-empty--${kind}`)} role="status">
      {art}
      <h2 className="browser-empty__title">{copy.title}</h2>
      <p className="browser-empty__body">{copy.body}</p>
      {kind === "filtered" && onClearFilter && (
        <Button variant="text" onClick={onClearFilter}>
          Clear filter
        </Button>
      )}
    </div>
  );
};

export const BrowserError = ({ onRetry }: { onRetry: () => void }) => (
  <div className="browser-empty browser-empty--error" role="alert">
    <span className="browser-empty__error-icon">
      <Icon name="error" size={40} />
    </span>
    <h2 className="browser-empty__title">Couldn&rsquo;t load your files</h2>
    <p className="browser-empty__body">
      Check your connection and try again.
    </p>
    <Button variant="tonal" icon="refresh" onClick={onRetry}>
      Try again
    </Button>
  </div>
);

/** A folder route whose folder does not exist (deleted, or a bad link). */
export const BrowserNotFound = ({ onBack }: { onBack: () => void }) => (
  <div className="browser-empty browser-empty--error" role="alert">
    <span className="browser-empty__error-icon">
      <Icon name="error" size={40} />
    </span>
    <h2 className="browser-empty__title">This folder isn&rsquo;t available</h2>
    <p className="browser-empty__body">
      It may have been deleted, or the link may be wrong.
    </p>
    <Button variant="tonal" onClick={onBack}>
      Go to My Drive
    </Button>
  </div>
);

/* ---------- Skeletons ---------- */

const WIDTHS = [62, 48, 70, 40, 56, 66, 44, 52, 60, 38];

export const BrowserSkeleton = ({
  layout,
  withFolders = true,
}: {
  layout: "list" | "grid";
  withFolders?: boolean;
}) => {
  if (layout === "list") {
    return (
      <div className="browser-skeleton browser-skeleton--list" aria-busy="true" aria-label="Loading">
        <div className="browser-skeleton__head">
          <Skeleton width={48} height={14} />
        </div>
        {WIDTHS.map((w, i) => (
          <div key={i} className="browser-skeleton__row">
            <Skeleton variant="rounded" width={24} height={24} />
            <Skeleton width={`${w * 0.6}%`} height={14} />
            <Skeleton className="browser-skeleton__col" width={72} height={14} />
            <Skeleton className="browser-skeleton__col" width={56} height={14} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="browser-skeleton browser-skeleton--grid" aria-busy="true" aria-label="Loading">
      {withFolders && (
        <>
          <Skeleton width={64} height={16} className="browser-skeleton__label" />
          <div className="browser-grid browser-grid--folders">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} variant="rounded" height={48} />
            ))}
          </div>
        </>
      )}
      <Skeleton width={48} height={16} className="browser-skeleton__label" />
      <div className="browser-grid browser-grid--files">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <Skeleton key={i} variant="rounded" height={236} />
        ))}
      </div>
    </div>
  );
};

/* ---------- Upload drop overlay ---------- */

export const BrowserDropOverlay = ({ folderName }: { folderName: string }) => (
  <div className="browser-drop-overlay" aria-live="polite">
    <div className="browser-drop-overlay__pill">
      <Icon name="upload-file" size={20} />
      <span>
        Drop files to upload them to <strong>{folderName}</strong>
      </span>
    </div>
  </div>
);
