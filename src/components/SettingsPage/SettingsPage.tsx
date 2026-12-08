import { useCallback, useEffect, useState } from "react";
import ChevronOutline from "../../icons/ChevronOutline";
import Header from "../Header/Header";
import classNames from "classnames";
import { useNavigate } from "react-router-dom";
import SettingsAccountSection from "./SettingsAccountSection";
import { getUserDetailedAPI, logoutAPI } from "../../api/userAPI";
import Spinner from "../Spinner/Spinner";
import Swal from "sweetalert2";
import SettingsGeneralSection from "./SettingsGeneralSection";
import { useClickOutOfBounds } from "../../hooks/utils";
import MenuIcon from "../../icons/MenuIcon";
import { ToastContainer } from "react-toastify";
import { toast } from "react-toastify";

const SettingsPage = () => {
  const [user, setUser] = useState(null);
  const [tab, setTab] = useState("account");
  const [showSidebarMobile, setShowSidebarMobile] = useState(false);
  const navigate = useNavigate();

  const getUser = useCallback(async () => {
    try {
      const userResponse = await getUserDetailedAPI();
      setUser(userResponse);
    } catch (e) {
      console.log("Loading user details error", e);
      const result = await Swal.fire({
        title: "Error loading user account",
        text: "There was an error loading your account, would you like to logout?",
        icon: "warning",
        showCancelButton: true,
        confirmButtonColor: "#3085d6",
        cancelButtonColor: "#d33",
        confirmButtonText: "Yes, logout",
      });
      if (result.value) {
        await toast.promise(logoutAPI(), {
          pending: "Logging out...",
          success: "Logged out",
          error: "Error Logging Out",
        });

        window.localStorage.removeItem("hasPreviouslyLoggedIn");

        navigate("/");
      } else {
        navigate("/home");
      }
    }
  }, [navigate]);

  useEffect(() => {
    getUser();
  }, [getUser]);

  const { wrapperRef } = useClickOutOfBounds(() => setShowSidebarMobile(false));

  const changeTab = (tab: string) => {
    setTab(tab);
    setShowSidebarMobile(false);
  };

  return (
    <div className="drive-app drive-settings-page">
      <div className="hidden sm:block">
        <Header />
      </div>
      <div className="drive-settings-layout">
        <aside
          ref={wrapperRef}
          className={classNames(
            "drive-settings-sidebar",
            {
              "drive-settings-sidebar--closed": !showSidebarMobile,
              "drive-settings-sidebar--open": showSidebarMobile,
            }
          )}
        >
          <button
            type="button"
            onClick={() => navigate("/home")}
            className="drive-settings-back"
          >
            <ChevronOutline className="rotate-90" />
            <span>Back to files</span>
          </button>

          <div className="drive-settings-sidebar__heading">
            <h1>Settings</h1>
            <p>Manage your myDrive experience</p>
          </div>

          <nav className="drive-settings-nav" aria-label="Settings sections">
            <button
              type="button"
              className={classNames(
                "drive-settings-nav__item",
                tab === "account" && "drive-settings-nav__item--active"
              )}
              onClick={() => changeTab("account")}
            >
              Account
            </button>
            <button
              type="button"
              className={classNames(
                "drive-settings-nav__item",
                tab === "general" && "drive-settings-nav__item--active"
              )}
              onClick={() => changeTab("general")}
            >
              General
            </button>
          </nav>
        </aside>

        <main className="drive-settings-main">
          <div className="drive-settings-mobile-bar sm:hidden">
            <button
              type="button"
              className="drive-icon-button"
              aria-label="Open settings navigation"
              onClick={() => setShowSidebarMobile(!showSidebarMobile)}
            >
              <MenuIcon className="w-6 h-6" />
            </button>
            <span>Settings</span>
          </div>

          {user && (
            <div className="drive-settings-panel">
              {tab === "account" && (
                <SettingsAccountSection user={user} getUser={getUser} />
              )}
              {tab === "general" && <SettingsGeneralSection />}
            </div>
          )}
          {!user && (
            <div className="drive-settings-loading">
              <Spinner />
            </div>
          )}
        </main>
      </div>
      <ToastContainer position="bottom-left" pauseOnFocusLoss={false} />
    </div>
  );
};

export default SettingsPage;
