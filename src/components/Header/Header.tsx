import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Swal from "sweetalert2";
import { toast } from "react-toastify";
import SearchBar from "../SearchBar/SearchBar";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { closeDrawer, openDrawer } from "../../reducers/leftSection";
import { useUtils } from "../../hooks/utils";
import { logoutAPI } from "../../api/userAPI";
import { useTheme, ThemePreference } from "../../theme/theme";
import IconButton from "../ui/IconButton";
import Tooltip from "../ui/Tooltip";
import Avatar from "../ui/Avatar";
import Logo from "../ui/Logo";
import Dialog from "../ui/Dialog";
import Button from "../ui/Button";
import { Menu, MenuDivider, MenuItem, MenuLabel, useMenu } from "../ui/Menu";

const PROJECT_URL = "https://github.com/subnub/myDrive";

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Device default" },
];

const Header = () => {
  const drawerOpen = useAppSelector((state) => state.leftSection.drawOpen);
  const userEmail = useAppSelector((state) => state.user.user?.email);
  const userName = useAppSelector((state) => state.user.user?.name);
  const { isSettings } = useUtils();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { preference, setPreference } = useTheme();
  const helpMenu = useMenu();
  const settingsMenu = useMenu();
  const accountMenu = useMenu();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const toggleDrawer = () => {
    dispatch(drawerOpen ? closeDrawer() : openDrawer());
  };

  // Same flow as SettingsAccountSection's "Sign out".
  const logoutClick = async () => {
    try {
      const result = await Swal.fire({
        title: "Logout?",
        icon: "info",
        showCancelButton: true,
        confirmButtonColor: "#3085d6",
        cancelButtonColor: "#d33",
        confirmButtonText: "Yes, logout",
      });

      if (!result.value) return;

      await toast.promise(logoutAPI(), {
        pending: "Logging out...",
        success: "Logged out",
        error: "Error Logging Out",
      });

      window.localStorage.removeItem("hasPreviouslyLoggedIn");

      navigate("/");
    } catch (e) {
      console.log("Error logging out", e);
    }
  };

  const themeSubmenu = THEME_OPTIONS.map((option) => (
    <MenuItem
      key={option.value}
      checked={preference === option.value}
      onSelect={() => setPreference(option.value)}
    >
      {option.label}
    </MenuItem>
  ));

  return (
    <header id="header" className="drive-header">
      {!isSettings && (
        <IconButton
          id="menu-icon"
          className="drive-header__menu"
          icon="menu"
          label="Main menu"
          aria-expanded={drawerOpen}
          aria-controls="drive-sidebar"
          onClick={toggleDrawer}
        />
      )}

      <div className="drive-header__brand">
        <Tooltip label="myDrive home">
          <button
            type="button"
            className="drive-header__brand-link"
            aria-label="myDrive home"
            onClick={() => navigate("/home")}
          >
            <Logo size={40} />
          </button>
        </Tooltip>
      </div>

      <div className="drive-header__search">
        <SearchBar />
      </div>

      <div className="drive-header__actions">
        <IconButton
          ref={helpMenu.anchorRef}
          className="drive-header__desktop-only"
          icon="help"
          label="Help"
          aria-haspopup="menu"
          aria-expanded={helpMenu.open}
          onClick={helpMenu.toggle}
        />
        <IconButton
          ref={settingsMenu.anchorRef}
          className="drive-header__desktop-only"
          icon="settings"
          label="Settings"
          aria-haspopup="menu"
          aria-expanded={settingsMenu.open}
          onClick={settingsMenu.toggle}
        />
        <Tooltip
          label={
            <>
              myDrive account
              {userEmail && (
                <>
                  <br />
                  {userEmail}
                </>
              )}
            </>
          }
        >
          <button
            ref={accountMenu.anchorRef}
            type="button"
            className="drive-account-button"
            aria-label={`myDrive account${userEmail ? `: ${userEmail}` : ""}`}
            aria-haspopup="menu"
            aria-expanded={accountMenu.open}
            onClick={accountMenu.toggle}
          >
            <Avatar email={userEmail} name={userName} size={32} />
          </button>
        </Tooltip>
      </div>

      <Menu {...helpMenu.props} placement="bottom-end" aria-label="Help">
        <MenuItem icon="keyboard" onSelect={() => setShortcutsOpen(true)}>
          Keyboard shortcuts
        </MenuItem>
        <MenuItem
          icon="open-in-new"
          onSelect={() => window.open(PROJECT_URL, "_blank", "noopener")}
        >
          myDrive project page
        </MenuItem>
      </Menu>

      <Menu {...settingsMenu.props} placement="bottom-end" aria-label="Settings">
        <MenuItem icon="settings" onSelect={() => navigate("/settings")}>
          Settings
        </MenuItem>
        <MenuItem icon="dark-mode" submenu={themeSubmenu}>
          Appearance
        </MenuItem>
        <MenuDivider />
        <MenuItem icon="keyboard" onSelect={() => setShortcutsOpen(true)}>
          Keyboard shortcuts
        </MenuItem>
      </Menu>

      <Menu
        {...accountMenu.props}
        placement="bottom-end"
        aria-label="Account"
        className="drive-account-menu"
      >
        <MenuLabel className="drive-account-menu__card">
          <Avatar email={userEmail} name={userName} size={64} />
          <span className="drive-account-menu__email">
            {userEmail || "Signed in"}
          </span>
          <span className="drive-account-menu__hint">myDrive account</span>
        </MenuLabel>
        <MenuDivider />
        <MenuItem icon="manage-account" onSelect={() => navigate("/settings")}>
          Manage account
        </MenuItem>
        <MenuItem icon="dark-mode" submenu={themeSubmenu}>
          Appearance
        </MenuItem>
        <MenuDivider />
        <MenuItem icon="logout" onSelect={logoutClick}>
          Sign out
        </MenuItem>
      </Menu>

      <Dialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        title="Keyboard shortcuts"
        size="sm"
        actions={
          <Button variant="text" onClick={() => setShortcutsOpen(false)}>
            Close
          </Button>
        }
      >
        <dl className="drive-shortcuts">
          <dt>
            <kbd>/</kbd>
          </dt>
          <dd>Search</dd>
          <dt>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
          </dt>
          <dd>Move through search suggestions and menus</dd>
          <dt>
            <kbd>Esc</kbd>
          </dt>
          <dd>Close menus, dialogs and suggestions</dd>
        </dl>
      </Dialog>
    </header>
  );
};

export default Header;
