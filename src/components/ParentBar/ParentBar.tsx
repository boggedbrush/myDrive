/**
 * ParentBar - Drive's large breadcrumb title for folder routes:
 *   My Drive  >  …  >  Parent  >  Current ▾
 * Ancestors come from the folder's parentList (names fetched with the same
 * folder-info query the app already uses). Which ancestors collapse into the
 * overflow menu depends on the width available: the oldest go first, "My
 * Drive" and the nearest ancestors are never truncated, and the current
 * folder's name only truncates once every ancestor has collapsed. Natural
 * widths are measured in a hidden copy of the path (kept in step by a
 * ResizeObserver) so nothing is guessed from a fixed count. The current
 * folder's caret opens its action menu. Ancestors
 * (and the root) accept dragged items. On mobile it becomes a back button +
 * current folder name.
 */
import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import classNames from "classnames";
import { useNavigate } from "react-router";
import { useQueries } from "@tanstack/react-query";
import { useUtils } from "../../hooks/utils";
import { useFolder } from "../../hooks/folders";
import { useContextMenu } from "../../hooks/contextMenu";
import { getFolderInfoAPI } from "../../api/foldersAPI";
import { FolderInterface } from "../../types/folders";
import ContextMenu from "../ContextMenu/ContextMenu";
import { Icon, IconButton, Menu, MenuItem, Skeleton, useMenu } from "../ui";
import { useBrowser } from "../BrowserContext/BrowserContext";

interface Crumb {
  id: string;
  name: string | null;
  to: string;
}

interface CrumbMetrics {
  /** Width the path may occupy, from the list's left edge to the nav's right edge. */
  available: number;
  /** Natural widths: root, overflow button, each ancestor, current folder. */
  root: number;
  overflow: number;
  ancestors: number[];
  current: number;
}

const sameMetrics = (a: CrumbMetrics | null, b: CrumbMetrics) =>
  !!a &&
  a.available === b.available &&
  a.root === b.root &&
  a.overflow === b.overflow &&
  a.current === b.current &&
  a.ancestors.length === b.ancestors.length &&
  a.ancestors.every((width, i) => width === b.ancestors[i]);

/** Narrowest the current folder's name is allowed to get before "My Drive" collapses too. */
const MIN_CURRENT_WIDTH = 140;

/**
 * How many of the oldest ancestors collapse into the overflow menu: the fewest
 * that lets the rest of the path show at natural width. If even with every
 * ancestor collapsed the current folder does not fit, the current folder's
 * name truncates; and only when that would leave it a sliver (under
 * MIN_CURRENT_WIDTH) does the root collapse into the menu as well.
 */
const countHidden = (metrics: CrumbMetrics | null, total: number) => {
  if (!metrics || total === 0) return { hidden: 0, hideRoot: false };
  const room = metrics.available - 2; // sub-pixel and focus-ring slack
  for (let hidden = 0; hidden < total; hidden++) {
    const shown = metrics.ancestors
      .slice(hidden)
      .reduce((sum, width) => sum + width, 0);
    const need =
      metrics.root +
      (hidden > 0 ? metrics.overflow : 0) +
      shown +
      metrics.current;
    if (need <= room) return { hidden, hideRoot: false };
  }
  const currentRoom = room - metrics.root - metrics.overflow;
  return {
    hidden: total,
    hideRoot: currentRoom < Math.min(metrics.current, MIN_CURRENT_WIDTH),
  };
};

const CrumbButton = ({ crumb, trash }: { crumb: Crumb; trash: boolean }) => {
  const navigate = useNavigate();
  const { dropTargetProps, dropTargetId } = useBrowser();
  const dropProps = trash || crumb.name === null ? {} : dropTargetProps(crumb.id, crumb.name);
  return (
    <button
      type="button"
      className={classNames("browser-crumb", {
        "browser-crumb--drop": dropTargetId === crumb.id,
      })}
      onClick={() => navigate(crumb.to)}
      {...dropProps}
    >
      {crumb.name === null ? <Skeleton width={96} height={20} /> : crumb.name}
    </button>
  );
};

const Separator = () => (
  <Icon name="chevron-right" size={24} className="browser-crumbs__sep" />
);

type AncestorCrumb = Crumb & { trashed?: boolean };

/** Label of a crumb; also used by the hidden measuring copy. */
const crumbLabel = (crumb: Crumb) =>
  crumb.name === null ? <Skeleton width={96} height={20} /> : crumb.name;

const CrumbTrail = ({
  root,
  ancestors,
  folder,
  isTrash,
}: {
  root: Crumb;
  ancestors: Crumb[];
  folder: FolderInterface;
  isTrash: boolean;
}) => {
  const navigate = useNavigate();
  const overflow = useMenu();
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const measureRef = useRef<HTMLOListElement>(null);
  const currentRef = useRef<HTMLButtonElement>(null);
  const [metrics, setMetrics] = useState<CrumbMetrics | null>(null);
  const {
    onContextMenu,
    closeContextMenu,
    clickStopPropagation,
    ...contextMenuState
  } = useContextMenu();

  const measure = useCallback(() => {
    const nav = navRef.current;
    const list = listRef.current;
    const copy = measureRef.current;
    if (!nav || !list || !copy) return;
    const widths = Array.from(copy.children).map(
      (child) => (child as HTMLElement).getBoundingClientRect().width,
    );
    // Children: root, overflow, ...ancestors, current.
    const next: CrumbMetrics = {
      available:
        nav.getBoundingClientRect().right - list.getBoundingClientRect().left,
      root: widths[0],
      overflow: widths[1],
      ancestors: widths.slice(2, widths.length - 1),
      current: widths[widths.length - 1],
    };
    setMetrics((prev) => (sameMetrics(prev, next) ? prev : next));
  }, []);

  // Measure before paint, then keep measuring when the nav resizes (window,
  // details panel) or any crumb's natural width changes (names loading, fonts).
  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (navRef.current) observer.observe(navRef.current);
    if (measureRef.current) {
      Array.from(measureRef.current.children).forEach((child) =>
        observer.observe(child),
      );
    }
    return () => observer.disconnect();
  }, [measure, ancestors.length]);

  const { hidden: hiddenCount, hideRoot } = countHidden(
    metrics,
    ancestors.length,
  );
  const hidden: Crumb[] = [
    ...(hideRoot ? [root] : []),
    ...ancestors.slice(0, hiddenCount),
  ];
  const visible = ancestors.slice(hiddenCount);
  const parentTo = ancestors.length ? ancestors[ancestors.length - 1].to : root.to;

  const openFolderMenu = () => {
    const rect = currentRef.current?.getBoundingClientRect();
    onContextMenu({
      clientX: rect ? rect.left : 0,
      clientY: rect ? rect.bottom + 4 : 0,
      stopPropagation: () => {},
      preventDefault: () => {},
    });
  };

  return (
    <nav className="browser-crumbs" aria-label="Folder path" ref={navRef}>
      <IconButton
        icon="arrow-back"
        label="Back"
        className="browser-crumbs__back"
        onClick={() => navigate(parentTo)}
      />
      <ol className="browser-crumbs__list" ref={listRef}>
        {!hideRoot && (
          <li className="browser-crumbs__ancestor">
            <CrumbButton crumb={root} trash={isTrash} />
            <Separator />
          </li>
        )}
        {hidden.length > 0 && (
          <li className="browser-crumbs__ancestor">
            <button
              ref={overflow.anchorRef}
              type="button"
              className="browser-crumb browser-crumb--overflow"
              aria-label="Show hidden folders in path"
              aria-haspopup="menu"
              aria-expanded={overflow.open}
              onClick={overflow.toggle}
            >
              <Icon name="more-horiz" size={20} />
            </button>
            <Menu {...overflow.props} aria-label="Hidden folders">
              {hidden.map((crumb) => (
                <MenuItem
                  key={crumb.id}
                  icon={
                    crumb === root ? (
                      <Icon name="my-drive" size={20} />
                    ) : (
                      <Icon name="folder" filled size={20} />
                    )
                  }
                  onSelect={() => navigate(crumb.to)}
                >
                  {crumb.name ?? "…"}
                </MenuItem>
              ))}
            </Menu>
            <Separator />
          </li>
        )}
        {visible.map((crumb) => (
          <li key={crumb.id} className="browser-crumbs__ancestor">
            <CrumbButton crumb={crumb} trash={isTrash} />
            <Separator />
          </li>
        ))}
        <li className="browser-crumbs__current">
          <button
            ref={currentRef}
            type="button"
            className="browser-crumb browser-crumb--current"
            aria-haspopup="menu"
            aria-expanded={contextMenuState.selected}
            aria-current="page"
            onClick={openFolderMenu}
          >
            <span className="browser-crumb__label" title={folder.name}>
              {folder.name}
            </span>
            <Icon name="arrow-drop-down" size={24} className="browser-crumb__caret" />
          </button>
        </li>
      </ol>
      {/* Hidden copy of the whole path at natural width, only for measuring. */}
      <ol className="browser-crumbs__measure" aria-hidden="true" ref={measureRef}>
        <li className="browser-crumbs__ancestor">
          <span className="browser-crumb">{crumbLabel(root)}</span>
          <Separator />
        </li>
        <li className="browser-crumbs__ancestor">
          <span className="browser-crumb browser-crumb--overflow">
            <Icon name="more-horiz" size={20} />
          </span>
          <Separator />
        </li>
        {ancestors.map((crumb) => (
          <li key={crumb.id} className="browser-crumbs__ancestor">
            <span className="browser-crumb">{crumbLabel(crumb)}</span>
            <Separator />
          </li>
        ))}
        <li className="browser-crumbs__current">
          <span className="browser-crumb browser-crumb--current">
            <span className="browser-crumb__label">{folder.name}</span>
            <Icon name="arrow-drop-down" size={24} className="browser-crumb__caret" />
          </span>
        </li>
      </ol>
      {contextMenuState.selected && (
        <div onClick={clickStopPropagation}>
          <ContextMenu
            folderMode={true}
            parentBarMode={true}
            contextSelected={contextMenuState}
            closeContext={closeContextMenu}
            folder={folder}
          />
        </div>
      )}
    </nav>
  );
};

const ParentBar = memo(() => {
  const { data: folder, isError: folderMissing } = useFolder(false);
  const { isTrash } = useUtils();

  const ancestorIds = ((folder as FolderInterface | null | undefined)?.parentList || []).filter(
    (id) => id && id !== "/"
  );
  const ancestorQueries = useQueries({
    queries: ancestorIds.map((id) => ({
      queryKey: ["folder", { id }] as [string, { id: string }],
      queryFn: getFolderInfoAPI,
      staleTime: 60_000,
    })),
  });

  if (!folder && folderMissing) {
    return (
      <h1 className="browser-title">{isTrash ? "Trash" : "My Drive"}</h1>
    );
  }

  if (!folder) {
    return (
      <div className="browser-crumbs">
        <Skeleton width={180} height={28} />
      </div>
    );
  }

  const root: Crumb = isTrash
    ? { id: "/", name: "Trash", to: "/trash" }
    : { id: "/", name: "My Drive", to: "/my-drive" };

  let ancestors: AncestorCrumb[] = ancestorIds.map((id, index) => {
    const info = ancestorQueries[index]?.data as FolderInterface | null | undefined;
    return {
      id,
      name: info ? info.name : ancestorQueries[index]?.isError ? "Folder" : null,
      to: isTrash ? `/folder-trash/${id}` : `/folder/${id}`,
      trashed: info?.trashed,
    };
  });
  if (isTrash) {
    // Inside Trash only the trashed part of the path is browsable.
    ancestors = ancestors.filter((crumb) => crumb.trashed);
  }

  return (
    <CrumbTrail root={root} ancestors={ancestors} folder={folder} isTrash={isTrash} />
  );
});

ParentBar.displayName = "ParentBar";

export default ParentBar;
