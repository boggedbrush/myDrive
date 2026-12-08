import React, { useRef, useState } from "react";
import SettingsChangePasswordPopup from "./SettingsChangePasswordPopup";
import { toast } from "react-toastify";
import { logoutAPI, resendVerifyEmailAPI } from "../../api/userAPI";
import Swal from "sweetalert2";
import { useNavigate } from "react-router-dom";

interface SettingsPageAccountProps {
  user: {
    _id: string;
    email: string;
    emailVerified: boolean;
  };
  getUser: () => void;
}

const SettingsPageAccount: React.FC<SettingsPageAccountProps> = ({
  user,
  getUser,
}) => {
  const [showChangePasswordPopup, setShowChangePasswordPopup] = useState(false);
  const lastSentEmailVerifiation = useRef(0);
  const navigate = useNavigate();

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

  const logoutAllClick = async () => {
    try {
      const result = await Swal.fire({
        title: "Logout all?",
        icon: "info",
        showCancelButton: true,
        confirmButtonColor: "#3085d6",
        cancelButtonColor: "#d33",
        confirmButtonText: "Yes, logout all",
      });

      if (!result.value) return;

      await toast.promise(logoutAPI(), {
        pending: "Logging out all...",
        success: "Logged out all",
        error: "Error Logging Out all",
      });

      window.localStorage.removeItem("hasPreviouslyLoggedIn");

      navigate("/");
    } catch (e) {
      console.log("Error logging out", e);
    }
  };

  const resendEmailVerification = async () => {
    try {
      const currentDate = Date.now();
      if (currentDate - lastSentEmailVerifiation.current < 1000 * 60 * 1) {
        await Swal.fire({
          title: "Please wait 1 minute before resending",
          icon: "warning",
          confirmButtonColor: "#3085d6",
          confirmButtonText: "Okay",
        });
        return;
      }
      lastSentEmailVerifiation.current = Date.now();

      await toast.promise(resendVerifyEmailAPI(), {
        pending: "Resending email verification...",
        success: "Email Verification Resent",
        error: "Error Resending Email Verification",
      });

      getUser();
    } catch (e) {
      console.log("Error resending email verification", e);
    }
  };

  return (
    <section
      className="drive-settings-section"
      aria-labelledby="account-settings-title"
    >
      {showChangePasswordPopup && (
        <SettingsChangePasswordPopup
          closePopup={() => setShowChangePasswordPopup(false)}
        />
      )}

      <header className="drive-settings-section__header">
        <h2 id="account-settings-title">Account</h2>
        <p>Manage your sign-in details and active sessions.</p>
      </header>

      <div className="drive-settings-group">
        <div className="drive-settings-row">
          <div className="drive-settings-row__copy">
            <h3>Email address</h3>
            <p>Used to sign in to myDrive</p>
          </div>
          <p className="drive-settings-row__value">{user.email}</p>
        </div>
        {"emailVerified" in user && !user.emailVerified && (
          <div className="drive-settings-row">
            <div className="drive-settings-row__copy">
              <h3>Email verification</h3>
              <p>Your email address has not been verified</p>
            </div>
            <button
              type="button"
              className="drive-settings-action"
              onClick={resendEmailVerification}
            >
              Resend email
            </button>
          </div>
        )}
        <div className="drive-settings-row">
          <div className="drive-settings-row__copy">
            <h3>Password</h3>
            <p>Update your account password</p>
          </div>
          <button
            type="button"
            className="drive-settings-action"
            onClick={() => setShowChangePasswordPopup(true)}
          >
            Change password
          </button>
        </div>
        <div className="drive-settings-row">
          <div className="drive-settings-row__copy">
            <h3>Current session</h3>
            <p>Sign out on this device</p>
          </div>
          <button
            type="button"
            className="drive-settings-action"
            onClick={logoutClick}
          >
            Sign out
          </button>
        </div>
        <div className="drive-settings-row">
          <div className="drive-settings-row__copy">
            <h3>All sessions</h3>
            <p>Sign out on every device using this account</p>
          </div>
          <button
            type="button"
            className="drive-settings-action drive-settings-action--danger"
            onClick={logoutAllClick}
          >
            Sign out everywhere
          </button>
        </div>
      </div>
    </section>
  );
};

export default SettingsPageAccount;
