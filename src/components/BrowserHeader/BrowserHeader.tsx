/**
 * BrowserHeader - Drive's page header row: large title (or the folder
 * breadcrumb) on the left; the list/grid segmented toggle and the details
 * (info) button on the right.
 */
import { memo } from "react";
import classNames from "classnames";
import { useLocation } from "react-router";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { setListView } from "../../reducers/general";
import { useUtils } from "../../hooks/utils";
import { useFolder } from "../../hooks/folders";
import { Icon, IconButton, Tooltip } from "../ui";
import ParentBar from "../ParentBar/ParentBar";
import { useBrowser } from "../BrowserContext/BrowserContext";

export const ViewToggle = () => {
  const listView = useAppSelector((state) => state.general.listView);
  const dispatch = useAppDispatch();

  const segment = (list: boolean) => {
    const selected = listView === list;
    const label = list ? "List layout" : "Grid layout";
    return (
      <Tooltip label={label}>
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          aria-label={label}
          className={classNames("browser-view-toggle__segment", {
            "browser-view-toggle__segment--selected": selected,
          })}
          onClick={() => dispatch(setListView(list))}
        >
          {selected && <Icon name="check" size={18} className="browser-view-toggle__check" />}
          <Icon name={list ? "list-view" : "grid-view"} size={18} />
        </button>
      </Tooltip>
    );
  };

  return (
    <>
      <div className="browser-view-toggle" role="radiogroup" aria-label="Layout">
        {segment(true)}
        {segment(false)}
      </div>
      <IconButton
        icon={listView ? "grid-view" : "list-view"}
        label={listView ? "Grid layout" : "List layout"}
        className="browser-view-toggle-compact"
        onClick={() => dispatch(setListView(!listView))}
      />
    </>
  );
};

const BrowserHeader = memo(() => {
  const { isHome, isMyDrive, isRecent, isStorage, isTrash, isSearch, isHomeFolder } =
    useUtils();
  const { pathname } = useLocation();
  const isFolderRoute = isHomeFolder || pathname.includes("/folder-trash/");
  const { data: folder } = useFolder(false);
  const detailsOpen = useAppSelector((state) => state.selected.mainSection.id !== "");
  const hasSelection = useAppSelector((state) => state.selected.multiSelectMode);
  const { toggleDetails } = useBrowser();

  const title = isHome
    ? "Welcome to myDrive"
    : isMyDrive
    ? "My Drive"
    : isRecent
    ? "Recent"
    : isStorage
    ? "Storage"
    : isSearch || pathname.includes("/search-trash/")
    ? "Search results"
    : isTrash && !isFolderRoute
    ? "Trash"
    : null;

  const detailsAvailable = detailsOpen || hasSelection || (isFolderRoute && !!folder);

  return (
    <div
      className={classNames("browser-header", { "browser-header--home": isHome })}
    >
      <div className="browser-header__title">
        {title ? <h1 className="browser-title">{title}</h1> : <ParentBar />}
      </div>
      <div className="browser-header__actions">
        {!isStorage && <ViewToggle />}
        <IconButton
          icon="info"
          label={
            detailsOpen
              ? "Hide details"
              : detailsAvailable
              ? "View details"
              : "Select an item to see its details"
          }
          className="browser-header__info"
          selected={detailsOpen}
          aria-pressed={detailsOpen}
          disabled={!detailsAvailable}
          onClick={() => toggleDetails(isFolderRoute ? folder : null)}
        />
      </div>
    </div>
  );
});

BrowserHeader.displayName = "BrowserHeader";

export default BrowserHeader;
