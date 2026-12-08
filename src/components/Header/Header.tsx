import { useNavigate } from "react-router-dom";
import SearchBar from "../SearchBar/SearchBar";
import MenuIcon from "../../icons/MenuIcon";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { closeDrawer, openDrawer } from "../../reducers/leftSection";
import { useUtils } from "../../hooks/utils";
import ChevronOutline from "../../icons/ChevronOutline";
import SettingsIconSolid from "../../icons/SettingsIconSolid";

const Header = () => {
  const drawerOpen = useAppSelector((state) => state.leftSection.drawOpen);
  const { isSettings } = useUtils();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  const openDrawerClick = () => {
    dispatch(openDrawer());
  };

  const closeDrawerClick = () => {
    dispatch(closeDrawer());
  };

  return (
    <header
      id="header"
      className="drive-header select-none fixed top-0 left-0 w-full z-10"
    >
      <div className="drive-header__inner flex justify-between items-center">
        <div className="drive-brand items-center w-[256px] hidden desktopMode:flex">
          <button
            type="button"
            aria-label="Go to myDrive home"
            className="drive-brand__button inline-flex items-center cursor-pointer"
            onClick={() => navigate("/home")}
          >
            <img
              className="drive-brand__mark"
              src="/images/icon.png"
              alt=""
            />
            <span>myDrive</span>
          </button>
        </div>
        {!isSettings && (
          <div className="items-center flex desktopMode:hidden mr-3">
            <button
              type="button"
              id="menu-icon"
              className="drive-icon-button"
              aria-label={drawerOpen ? "Close navigation" : "Open navigation"}
              onClick={drawerOpen ? closeDrawerClick : openDrawerClick}
            >
              {drawerOpen ? (
                <ChevronOutline id="menu-icon" className="w-6 rotate-90" />
              ) : (
                <MenuIcon id="menu-icon" className="w-6" />
              )}
            </button>
          </div>
        )}
        <SearchBar />
        <div className="drive-header__actions justify-end w-[270px] hidden desktopMode:flex">
          {!isSettings && (
            <button
              type="button"
              aria-label="Open settings"
              title="Settings"
              onClick={() => navigate("/settings")}
              className="drive-icon-button"
            >
              <SettingsIconSolid className="w-6 h-6" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

export default Header;
