/**
 * ParentBar - Drive's large breadcrumb title for folder routes:
 *   My Drive  >  …  >  Parent  >  Current ▾
 * Ancestors come from the folder's parentList (names fetched with the same
 * folder-info query the app already uses); middle ancestors collapse into an
 * overflow menu. The current folder's caret opens its action menu. Ancestors
 * (and the root) accept dragged items. On mobile it becomes a back button +
 * current folder name.
 */
import { memo, useRef } from "react";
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

const MAX_VISIBLE_ANCESTORS = 2;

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

// Material Symbols "more_horiz" (not in the shared icon set).
const MoreHoriz = () => (
  <svg viewBox="0 -960 960 960" width={20} height={20} fill="currentColor" aria-hidden="true">
    <path d="M240-400q-33 0-56.5-23.5T160-480q0-33 23.5-56.5T240-560q33 0 56.5 23.5T320-480q0 33-23.5 56.5T240-400Zm240 0q-33 0-56.5-23.5T400-480q0-33 23.5-56.5T480-560q33 0 56.5 23.5T560-480q0 33-23.5 56.5T480-400Zm240 0q-33 0-56.5-23.5T640-480q0-33 23.5-56.5T720-560q33 0 56.5 23.5T800-480q0 33-23.5 56.5T720-400Z" />
  </svg>
);

const Separator = () => (
  <Icon name="chevron-right" size={24} className="browser-crumbs__sep" />
);

const ParentBar = memo(() => {
  const { data: folder } = useFolder(false);
  const navigate = useNavigate();
  const { isTrash } = useUtils();
  const overflow = useMenu();
  const currentRef = useRef<HTMLButtonElement>(null);
  const {
    onContextMenu,
    closeContextMenu,
    clickStopPropagation,
    ...contextMenuState
  } = useContextMenu();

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

  let ancestors: Crumb[] = ancestorIds.map((id, index) => {
    const info = ancestorQueries[index]?.data as FolderInterface | null | undefined;
    return {
      id,
      name: info ? info.name : ancestorQueries[index]?.isError ? "Folder" : null,
      to: isTrash ? `/folder-trash/${id}` : `/folder/${id}`,
      trashed: info?.trashed,
    } as Crumb & { trashed?: boolean };
  });
  if (isTrash) {
    // Inside Trash only the trashed part of the path is browsable.
    ancestors = ancestors.filter(
      (crumb) => (crumb as Crumb & { trashed?: boolean }).trashed
    );
  }

  const hidden =
    ancestors.length > MAX_VISIBLE_ANCESTORS
      ? ancestors.slice(0, ancestors.length - (MAX_VISIBLE_ANCESTORS - 1))
      : [];
  const visible = hidden.length ? ancestors.slice(hidden.length) : ancestors;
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
    <nav className="browser-crumbs" aria-label="Folder path">
      <IconButton
        icon="arrow-back"
        label="Back"
        className="browser-crumbs__back"
        onClick={() => navigate(parentTo)}
      />
      <ol className="browser-crumbs__list">
        <li className="browser-crumbs__ancestor">
          <CrumbButton crumb={root} trash={isTrash} />
          <Separator />
        </li>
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
              <MoreHoriz />
            </button>
            <Menu {...overflow.props} aria-label="Hidden folders">
              {hidden.map((crumb) => (
                <MenuItem
                  key={crumb.id}
                  icon={<Icon name="folder" filled size={20} />}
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
});

ParentBar.displayName = "ParentBar";

export default ParentBar;
