import { useState } from "react";
import CloseIcon from "../../icons/CloseIcon";
import classNames from "classnames";
import { toast } from "react-toastify";
import { changePasswordAPI } from "../../api/userAPI";
import { AxiosError } from "axios";

interface SettingsChangePasswordPopupProps {
  closePopup: () => void;
}

const SettingsChangePasswordPopup: React.FC<
  SettingsChangePasswordPopupProps
> = ({ closePopup }) => {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [verifyNewPassword, setVerifyNewPassword] = useState("");
  const [loadingChangePassword, setLoadingChangePassword] = useState(false);

  const inputDisabled = (() => {
    if (
      loadingChangePassword ||
      currentPassword.length === 0 ||
      newPassword.length === 0 ||
      verifyNewPassword.length === 0
    ) {
      return true;
    }

    if (newPassword !== verifyNewPassword) {
      return true;
    }

    if (newPassword.length < 6) {
      return true;
    }

    return false;
  })();

  const errorMessage = (() => {
    if (newPassword.length === 0) {
      return "";
    }

    if (newPassword.length < 6) {
      return "Password must be at least 6 characters";
    } else if (newPassword.length > 256) {
      return "Password must be less than 256 characters";
    }

    if (
      newPassword.length &&
      verifyNewPassword.length &&
      newPassword !== verifyNewPassword
    ) {
      return "Passwords do not match";
    }

    return "";
  })();

  const submitPasswordChange = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoadingChangePassword(true);
    try {
      await toast.promise(changePasswordAPI(currentPassword, newPassword), {
        pending: "Changing password...",
        success: "Password Changed",
      });
      closePopup();
    } catch (e) {
      if (e instanceof AxiosError && e.response?.status === 401) {
        toast.error("Incorrect password");
      } else {
        toast.error("Error changing password");
      }
      console.log("Error changing password", e);
    } finally {
      setLoadingChangePassword(false);
    }
  };

  const outterWrapperClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).id !== "outer-wrapper") return;
    closePopup();
  };

  return (
    <div
      id="outer-wrapper"
      className="drive-settings-modal"
      onClick={outterWrapperClick}
    >
      <div
        className="drive-settings-dialog animate"
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-password-title"
      >
        <header className="drive-settings-dialog__header">
          <div>
            <h2 id="change-password-title">Change password</h2>
            <p>Use at least 6 characters for your new password.</p>
          </div>
          <button
            type="button"
            className="drive-settings-dialog__close"
            aria-label="Close password dialog"
            onClick={closePopup}
          >
            <CloseIcon />
          </button>
        </header>
        <form className="drive-settings-dialog__form" onSubmit={submitPasswordChange}>
          <label className="drive-settings-field">
            <span>Current password</span>
            <input
              className="drive-settings-field__input"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </label>

          <label className="drive-settings-field">
            <span>New password</span>
            <input
              className="drive-settings-field__input"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </label>

          <label className="drive-settings-field">
            <span>Confirm new password</span>
            <input
              className="drive-settings-field__input"
              type="password"
              value={verifyNewPassword}
              onChange={(e) => setVerifyNewPassword(e.target.value)}
            />
          </label>

          {errorMessage && (
            <p className="drive-settings-field__error" role="alert">
              {errorMessage}
            </p>
          )}

          <footer className="drive-settings-dialog__actions">
            <button
              type="button"
              className="drive-settings-dialog__secondary"
              onClick={closePopup}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={classNames(
                "drive-settings-dialog__primary",
                {
                  "drive-settings-dialog__primary--disabled": inputDisabled,
                }
              )}
              disabled={inputDisabled}
            >
              Change password
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
};

export default SettingsChangePasswordPopup;
