import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import classNames from "classnames";
import SettingsAccountSection from "./SettingsAccountSection";
import SettingsGeneralSection from "./SettingsGeneralSection";
import SettingsAppearanceSection from "./SettingsAppearanceSection";
import { getUserDetailedAPI, logoutAPI } from "../../api/userAPI";
import {
  Button,
  Dialog,
  Icon,
  IconButton,
  Logo,
  SnackbarContainer,
  Skeleton,
} from "../ui";
import type { IconName } from "../ui";
import { toast } from "react-toastify";

type SettingsTab = "general" | "appearance" | "account";

const TABS: { id: SettingsTab; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "appearance", label: "Appearance", icon: "dark-mode" },
  { id: "account", label: "Account", icon: "account" },
];

const SettingsPage = () => {
  const [user, setUser] = useState(null);
  const [tab, setTab] = useState<SettingsTab>("general");
  const [loadError, setLoadError] = useState(false);
  const navigate = useNavigate();

  const getUser = useCallback(async () => {
    try {
      const userResponse = await getUserDetailedAPI();
      setUser(userResponse);
    } catch (e) {
      console.log("Loading user details error", e);
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    getUser();
  }, [getUser]);

  const logoutAfterError = async () => {
    setLoadError(false);
    try {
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

  const closeAfterError = () => {
    setLoadError(false);
    navigate("/home");
  };

  return (
    <div className="settings-page">
      <header className="settings-header">
        <Link to="/home" className="settings-header__brand" aria-label="myDrive home">
          <Logo size={32} />
        </Link>
        <div className="settings-header__title">
          <IconButton
            icon="arrow-back"
            label="Back to files"
            onClick={() => navigate("/home")}
          />
          <h1>Settings</h1>
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections" role="tablist" aria-orientation="vertical">
          {TABS.map((item) => (
            <button
              key={item.id}
              id={`settings-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={classNames("settings-nav__item", {
                "settings-nav__item--active": tab === item.id,
              })}
              onClick={() => setTab(item.id)}
            >
              <Icon name={item.icon} size={20} filled={tab === item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <main className="settings-panel">
          {tab === "general" && <SettingsGeneralSection />}
          {tab === "appearance" && <SettingsAppearanceSection />}
          {tab === "account" &&
            (user ? (
              <SettingsAccountSection user={user} getUser={getUser} />
            ) : (
              <div className="settings-section" aria-busy="true">
                <Skeleton width={160} height={32} />
                <Skeleton variant="rounded" height={64} />
                <Skeleton variant="rounded" height={64} />
                <Skeleton variant="rounded" height={64} />
              </div>
            ))}
        </main>
      </div>

      <Dialog
        open={loadError}
        onClose={closeAfterError}
        title="Error loading user account"
        description="There was an error loading your account, would you like to logout?"
        actions={
          <>
            <Button variant="text" onClick={closeAfterError}>
              Cancel
            </Button>
            <Button variant="text" onClick={logoutAfterError}>
              Yes, logout
            </Button>
          </>
        }
      />
      <SnackbarContainer />
    </div>
  );
};

export default SettingsPage;
