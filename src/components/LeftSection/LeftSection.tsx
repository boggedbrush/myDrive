import { CSSProperties, MouseEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import classNames from "classnames";
import { useUtils } from "../../hooks/utils";
import AddNewDropdown from "../AddNewDropdown/AddNewDropdown";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { closeDrawer } from "../../reducers/leftSection";
import { addNavigationMap } from "../../reducers/selected";
import { useRootFolders } from "../../hooks/folders";
import { useStorageUsage } from "../../hooks/files";
import formatStorageSize from "../../utils/formatStorageSize";
import Icon, { IconName } from "../ui/Icon/Icon";
import { LinearProgress } from "../ui/Progress";
import Logo from "../ui/Logo";
import SidebarFolderTree from "./SidebarFolderTree";

interface NavItemProps {
  icon: IconName;
  label: string;
  active: boolean;
  onClick: () => void;
  className?: string;
}

const NavItem = ({ icon, label, active, onClick, className }: NavItemProps) => (
  <div
    className={classNames(
      "drive-nav-item",
      { "drive-nav-item--active": active },
      className,
    )}
  >
    <button
      type="button"
      className="drive-nav-item__link"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      <Icon
        name={icon}
        filled={active}
        size={20}
        className="drive-nav-item__icon"
      />
      <span className="drive-nav-item__label">{label}</span>
    </button>
  </div>
);

const MOBILE_QUERY = "(max-width: 1099.98px)";

const LeftSection = ({
  scrollDivRef,
}: {
  scrollDivRef: React.RefObject<HTMLDivElement | null>;
}) => {
  const [newMenuAnchor, setNewMenuAnchor] = useState<HTMLElement | null>(null);
  const [newMenuFocus, setNewMenuFocus] = useState<"menu" | "first">("menu");
  const [isMyDriveOpen, setIsMyDriveOpen] = useState(true);
  const leftSectionOpen = useAppSelector((state) => state.leftSection.drawOpen);
  const { data: rootFolders } = useRootFolders();
  const { data: storageUsage } = useStorageUsage();
  const {
    isHome,
    isMyDrive,
    isRecent,
    isStorage,
    isMedia,
    isHomeFolder,
    isTrash,
    isSettings,
  } = useUtils();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const sidebarRef = useRef<HTMLElement>(null);

  const openNewMenu = (e: MouseEvent<HTMLElement>) => {
    const target = e.currentTarget;
    if (newMenuAnchor === target) {
      setNewMenuAnchor(null);
      return;
    }
    setNewMenuFocus(e.detail === 0 ? "first" : "menu");
    setNewMenuAnchor(target);
  };

  const closeNewMenu = () => setNewMenuAnchor(null);
  const isFabAnchor = !!newMenuAnchor?.classList.contains("drive-fab");

  const goTo = (path: string) => {
    dispatch(closeDrawer());
    dispatch(
      addNavigationMap({
        url: window.location.pathname,
        scrollTop: scrollDivRef.current?.scrollTop || 0,
      }),
    );
    navigate(path);
  };

  // Modal drawer (mobile): Escape closes, focus moves into the drawer.
  useEffect(() => {
    if (!leftSectionOpen) return;
    const isMobile = window.matchMedia?.(MOBILE_QUERY).matches;
    if (isMobile) {
      sidebarRef.current
        ?.querySelector<HTMLElement>(".drive-nav-item__link")
        ?.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dispatch(closeDrawer());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [leftSectionOpen, dispatch]);

  const usedStorage = storageUsage?.used || 0;
  const totalStorage = storageUsage?.total || 0;
  const storagePercent = totalStorage
    ? Math.min(100, Math.max(0, (usedStorage / totalStorage) * 100))
    : 0;

  return (
    <>
      <div
        className={classNames("drive-sidebar__scrim", {
          "drive-sidebar__scrim--open": leftSectionOpen,
        })}
        aria-hidden="true"
        onClick={() => dispatch(closeDrawer())}
      />
      <aside
        ref={sidebarRef}
        id="drive-sidebar"
        aria-label="Navigation"
        className={classNames("drive-sidebar", {
          "drive-sidebar--open": leftSectionOpen,
        })}
      >
        <div className="drive-sidebar__drawer-brand">
          <Logo size={32} />
        </div>

        <div className="drive-sidebar__new">
          <button
            type="button"
            className="drive-new-button"
            aria-haspopup="menu"
            aria-expanded={!!newMenuAnchor}
            onClick={openNewMenu}
          >
            <Icon name="add" size={24} />
            <span>New</span>
          </button>
        </div>

        <nav className="drive-nav" aria-label="File navigation">
          <div className="drive-nav__group">
            <NavItem
              icon="home"
              label="Home"
              active={isHome}
              onClick={() => goTo("/home")}
            />
            <div
              className={classNames("drive-nav-item", {
                "drive-nav-item--active": isMyDrive,
              })}
              style={{ "--depth": 0 } as CSSProperties}
            >
              <button
                type="button"
                className="drive-nav-item__toggle"
                aria-label={
                  isMyDriveOpen ? "Collapse My Drive" : "Expand My Drive"
                }
                aria-expanded={isMyDriveOpen}
                onClick={() => setIsMyDriveOpen(!isMyDriveOpen)}
              >
                <Icon name="arrow-right" size={20} />
              </button>
              <button
                type="button"
                className="drive-nav-item__link"
                aria-current={isMyDrive ? "page" : undefined}
                onClick={() => goTo("/my-drive")}
              >
                <Icon
                  name="my-drive"
                  filled={isMyDrive || isHomeFolder}
                  size={20}
                  className="drive-nav-item__icon"
                />
                <span className="drive-nav-item__label">My Drive</span>
              </button>
            </div>
            {isMyDriveOpen && rootFolders && rootFolders.length > 0 && (
              <SidebarFolderTree folders={rootFolders} goTo={goTo} />
            )}
          </div>

          <div className="drive-nav__group">
            <NavItem
              icon="media"
              label="Media"
              active={isMedia}
              onClick={() => goTo("/media")}
            />
            <NavItem
              icon="recent"
              label="Recent"
              active={isRecent}
              onClick={() => goTo("/recent")}
            />
          </div>

          <div className="drive-nav__group">
            <NavItem
              icon="trash"
              label="Trash"
              active={isTrash}
              onClick={() => goTo("/trash")}
            />
            <NavItem
              icon="storage"
              label="Storage"
              active={isStorage}
              onClick={() => goTo("/storage")}
            />
            <div className="drive-storage-meter" aria-label="Storage usage">
              {totalStorage > 0 && (
                <LinearProgress
                  value={storagePercent}
                  className="drive-storage-meter__bar"
                  aria-label="Storage used"
                />
              )}
              <p className="drive-storage-meter__text">
                {formatStorageSize(usedStorage)}
                {totalStorage > 0 && (
                  <> of {formatStorageSize(totalStorage)}</>
                )}{" "}
                used
              </p>
            </div>
          </div>

          <div className="drive-nav__group drive-nav__group--mobile-only">
            <NavItem
              icon="settings"
              label="Settings"
              active={isSettings}
              onClick={() => goTo("/settings")}
            />
          </div>
        </nav>
      </aside>

      {!isTrash && !isSettings && !leftSectionOpen && (
        <button
          type="button"
          className="drive-fab"
          aria-label="New"
          aria-haspopup="menu"
          aria-expanded={!!newMenuAnchor}
          onClick={openNewMenu}
        >
          <Icon name="add" size={28} />
        </button>
      )}

      <AddNewDropdown
        isDropdownOpen={!!newMenuAnchor}
        closeDropdown={closeNewMenu}
        anchorEl={newMenuAnchor}
        placement={isFabAnchor ? "top-end" : "bottom-start"}
        offset={isFabAnchor ? 8 : -(newMenuAnchor?.offsetHeight || 0)}
        initialFocus={newMenuFocus}
      />
    </>
  );
};

export default LeftSection;
