import React, { useRef, useState } from "react";
import SettingsChangePasswordPopup from "./SettingsChangePasswordPopup";
import {
  logoutAPI,
  logoutAllAPI,
  resendVerifyEmailAPI,
} from "../../api/userAPI";
import { useNavigate } from "react-router";
import { Button, Dialog, Icon, showSnackbar } from "../ui";
import { SettingsGroup, SettingsRow } from "./SettingsRow";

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
  const [confirmLogout, setConfirmLogout] = useState<"one" | "all" | null>(
    null
  );
  const lastSentEmailVerifiation = useRef(0);
  const navigate = useNavigate();

  // "All devices" revokes every refresh token on the server (logout-all).
  const logout = async (all: boolean) => {
    setConfirmLogout(null);
    try {
      await (all ? logoutAllAPI() : logoutAPI());
    } catch (e) {
      console.log("Error logging out", e);
      showSnackbar("Couldn\u2019t sign out. Try again.");
      return;
    }
    window.localStorage.removeItem("hasPreviouslyLoggedIn");
    navigate("/");
  };

  const resendEmailVerification = async () => {
    try {
      const currentDate = Date.now();
      if (currentDate - lastSentEmailVerifiation.current < 1000 * 60 * 1) {
        showSnackbar("Wait a minute before sending another email");
        return;
      }
      lastSentEmailVerifiation.current = Date.now();

      await resendVerifyEmailAPI();
      showSnackbar("Verification email sent");
      getUser();
    } catch (e) {
      console.log("Error resending email verification", e);
      showSnackbar("Couldn\u2019t send the email. Try again.");
    }
  };

  const unverified = "emailVerified" in user && !user.emailVerified;

  return (
    <div className="settings-section" role="tabpanel" aria-labelledby="settings-tab-account">
      <h2 className="settings-section__title">Account</h2>

      <SettingsGroup title="Sign-in">
        <SettingsRow
          label="Email address"
          description="Used to sign in to myDrive"
        >
          <span className="settings-value">{user.email}</span>
        </SettingsRow>
        {"emailVerified" in user && (
          <SettingsRow
            label="Email verification"
            description={
              unverified
                ? "Your email address has not been verified"
                : "Your email address is verified"
            }
          >
            {unverified ? (
              <div className="settings-inline">
                <Button variant="outlined" onClick={resendEmailVerification}>
                  Resend email
                </Button>
              </div>
            ) : (
              <span className="settings-status">
                <Icon name="check-circle" size={20} filled />
                Verified
              </span>
            )}
          </SettingsRow>
        )}
        <SettingsRow label="Password" description="Update your account password">
          <Button
            variant="outlined"
            onClick={() => setShowChangePasswordPopup(true)}
          >
            Change password
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Sessions">
        <SettingsRow label="This device" description="Sign out on this device">
          <Button
            variant="outlined"
            icon="logout"
            onClick={() => logout(false)}
          >
            Sign out
          </Button>
        </SettingsRow>
        <SettingsRow
          label="All devices"
          description="Sign out everywhere this account is signed in"
        >
          <Button
            variant="outlined"
            danger
            onClick={() => setConfirmLogout("all")}
          >
            Sign out of all devices
          </Button>
        </SettingsRow>
      </SettingsGroup>

      {showChangePasswordPopup && (
        <SettingsChangePasswordPopup
          closePopup={() => setShowChangePasswordPopup(false)}
        />
      )}

      <Dialog
        open={confirmLogout !== null}
        onClose={() => setConfirmLogout(null)}
        title={confirmLogout === "all" ? "Sign out of all devices?" : "Sign out?"}
        description={
          confirmLogout === "all"
            ? "You will be signed out of myDrive everywhere this account is in use."
            : "You will be signed out of myDrive on this device."
        }
        actions={
          <>
            <Button variant="text" onClick={() => setConfirmLogout(null)}>
              Cancel
            </Button>
            <Button
              variant="text"
              danger={confirmLogout === "all"}
              onClick={() => logout(confirmLogout === "all")}
            >
              {confirmLogout === "all" ? "Sign out of all devices" : "Sign out"}
            </Button>
          </>
        }
      />
    </div>
  );
};

export default SettingsPageAccount;
