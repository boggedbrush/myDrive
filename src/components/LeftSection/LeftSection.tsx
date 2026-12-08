import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useClickOutOfBounds, useUtils } from "../../hooks/utils";
import AddNewDropdown from "../AddNewDropdown/AddNewDropdown";
import TrashIcon from "../../icons/TrashIcon";
import classNames from "classnames";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { closeDrawer } from "../../reducers/leftSection";
import SettingsIcon from "../../icons/SettingsIcon";
import HomeIconOutline from "../../icons/HomeIconOutline";
import { addNavigationMap } from "../../reducers/selected";
import FolderIcon from "../../icons/FolderIcon";
import ClockIcon from "../../icons/ClockIcon";
import ChevronSolid from "../../icons/ChevronSolid";
import { useRootFolders } from "../../hooks/folders";
import { useStorageUsage } from "../../hooks/files";
import { useLocation } from "react-router-dom";
import HomeListIcon from "../../icons/HomeListIcon";
import PhotoIcon from "../../icons/PhotoIcon";
import formatStorageSize from "../../utils/formatStorageSize";

const LeftSection = ({
  scrollDivRef,
}: {
  scrollDivRef: React.RefObject<HTMLDivElement>;
}) => {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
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
  const location = useLocation();
  const addNewDisabled = useRef(false);
  const closeDropdownDisabled = useRef(true);

  const openDropdown = () => {
    if (addNewDisabled.current) return;
    addNewDisabled.current = true;
    closeDropdownDisabled.current = true;
    setIsDropdownOpen(true);
    setTimeout(() => (closeDropdownDisabled.current = false), 300);
  };

  const closeDropdown = useCallback(() => {
    if (closeDropdownDisabled.current) return;
    addNewDisabled.current = true;
    closeDropdownDisabled.current = true;
    setIsDropdownOpen(false);

    // Clicking out of bounds on the add new button will cause it to reopen
    setTimeout(() => (addNewDisabled.current = false), 300);
  }, []);

  const goHome = () => {
    dispatch(closeDrawer());
    dispatch(
      addNavigationMap({
        url: window.location.pathname,
        scrollTop: scrollDivRef.current?.scrollTop || 0,
      })
    );
    navigate("/home");
  };

  const goTrash = () => {
    dispatch(closeDrawer());
    dispatch(
      addNavigationMap({
        url: window.location.pathname,
        scrollTop: scrollDivRef.current?.scrollTop || 0,
      })
    );
    navigate("/trash");
  };

  const goTo = (path: string) => {
    dispatch(closeDrawer());
    dispatch(
      addNavigationMap({
        url: window.location.pathname,
        scrollTop: scrollDivRef.current?.scrollTop || 0,
      })
    );
    navigate(path);
  };

  const goSettings = () => {
    dispatch(closeDrawer());
    dispatch(
      addNavigationMap({
        url: window.location.pathname,
        scrollTop: scrollDivRef.current?.scrollTop || 0,
      })
    );
    navigate("/settings");
  };

  const closeDrawerEvent = useCallback(
    (e: MouseEvent | TouchEvent) => {
      if (!leftSectionOpen) return;

      const target = e.target as HTMLElement;

      const idsToIgnore = ["search-bar", "menu-icon", "header"];

      if (!target || idsToIgnore.includes(target.id)) {
        return;
      }

      dispatch(closeDrawer());
    },
    [leftSectionOpen]
  );

  const { wrapperRef } = useClickOutOfBounds(closeDrawerEvent, leftSectionOpen);
  const usedStorage = storageUsage?.used || 0;
  const totalStorage = storageUsage?.total || 0;
  const storagePercent = totalStorage
    ? Math.min(100, Math.max(0, (usedStorage / totalStorage) * 100))
    : 0;

  return (
    <div
      ref={wrapperRef}
      className={classNames(
        "drive-sidebar fixed desktopMode:relative w-[257px] min-w-[257px] h-full z-20 desktopMode:z-0 animate-movement",
        {
          "-left-[257px] desktopMode:left-0": !leftSectionOpen,
          "left-0": leftSectionOpen,
        }
      )}
    >
      <div className="drive-sidebar__content flex flex-col h-full select-none text-sm">
        <div className="drive-new-wrap">
          <div className="relative">
            <button
              type="button"
              onClick={openDropdown}
              className="drive-new-button"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z" />
              </svg>
              <span>New</span>
            </button>
            <AddNewDropdown
              closeDropdown={closeDropdown}
              isDropdownOpen={isDropdownOpen}
            />
          </div>
        </div>

        <nav className="drive-nav" aria-label="File navigation">
          <button
            type="button"
            className={classNames("drive-nav-item", {
              "drive-nav-item--active": isHome,
            })}
            onClick={goHome}
          >
            <HomeIconOutline />
            <span>Home</span>
          </button>

          <button
            type="button"
            className={classNames("drive-nav-item", {
              "drive-nav-item--active": isMedia,
            })}
            onClick={() => goTo("/media")}
          >
            <PhotoIcon />
            <span>Media</span>
          </button>

          <div className="drive-nav-tree">
            <div
              className={classNames(
                "drive-nav-item drive-nav-tree__root",
                {
                  "drive-nav-item--active": isMyDrive || isHomeFolder,
                }
              )}
            >
              <button
                type="button"
                className="drive-nav-tree__toggle"
                aria-label={
                  isMyDriveOpen ? "Collapse My Drive" : "Expand My Drive"
                }
                aria-expanded={isMyDriveOpen}
                onClick={() => setIsMyDriveOpen(!isMyDriveOpen)}
              >
                <ChevronSolid
                  className={classNames({ "-rotate-90": !isMyDriveOpen })}
                />
              </button>
              <button
                type="button"
                className="drive-nav-tree__root-link"
                onClick={() => goTo("/my-drive")}
              >
                <HomeListIcon />
                <span>My Drive</span>
              </button>
            </div>

            {isMyDriveOpen && rootFolders && rootFolders.length > 0 && (
              <div className="drive-nav-tree__children">
                {rootFolders.map((folder) => (
                  <button
                    type="button"
                    className={classNames("drive-nav-tree__child", {
                      "drive-nav-tree__child--active":
                        location.pathname === `/folder/${folder._id}`,
                    })}
                    title={folder.name}
                    key={folder._id}
                    onClick={() => goTo(`/folder/${folder._id}`)}
                  >
                    <ChevronSolid className="-rotate-90" />
                    <FolderIcon />
                    <span>{folder.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className={classNames("drive-nav-item", {
              "drive-nav-item--active": isRecent,
            })}
            onClick={() => goTo("/recent")}
          >
            <ClockIcon />
            <span>Recent</span>
          </button>

          <div className="drive-nav__spacer drive-nav__spacer--grow" />

          <button
            type="button"
            className={classNames("drive-nav-item", {
              "drive-nav-item--active": isTrash,
            })}
            onClick={goTrash}
          >
            <TrashIcon />
            <span>Trash</span>
          </button>

          <button
            type="button"
            className={classNames("drive-nav-item", {
              "drive-nav-item--active": isStorage,
            })}
            onClick={() => goTo("/storage")}
          >
            <img
              className="drive-nav-item__storage-icon"
              src="/images/icon.png"
              alt=""
            />
            <span>Storage</span>
          </button>

          <button
            type="button"
            className={classNames(
              "drive-nav-item desktopMode:hidden",
              { "drive-nav-item--active": isSettings }
            )}
            onClick={goSettings}
          >
            <SettingsIcon />
            <span>Settings</span>
          </button>

          <div className="drive-storage" aria-label="Storage usage">
            {totalStorage > 0 && (
              <div className="drive-storage__bar" aria-hidden="true">
                <span style={{ width: `${storagePercent}%` }} />
              </div>
            )}
            <p>
              {formatStorageSize(usedStorage)}
              {totalStorage > 0 && (
                <>
                  {" "}of {formatStorageSize(totalStorage)}
                </>
              )}{" "}
              used
            </p>
          </div>
        </nav>
      </div>
    </div>
  );
};

export default LeftSection;
