import { useState } from "react";
import { toast } from "react-toastify";
import { changePasswordAPI } from "../../api/userAPI";
import { AxiosError } from "axios";
import { Button, Dialog } from "../ui";
import { PasswordField } from "../LoginPage/AuthCard";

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

  const mismatch = errorMessage === "Passwords do not match";

  const submitPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inputDisabled) return;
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

  return (
    <Dialog
      open
      onClose={closePopup}
      title="Change password"
      description="Use at least 6 characters for your new password."
      actions={
        <>
          <Button variant="text" onClick={closePopup}>
            Cancel
          </Button>
          <Button
            variant="filled"
            type="submit"
            form="change-password-form"
            disabled={inputDisabled}
          >
            Change password
          </Button>
        </>
      }
    >
      <form
        id="change-password-form"
        className="settings-password-form"
        onSubmit={submitPasswordChange}
        noValidate
      >
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          error={(mismatch ? "" : errorMessage) || undefined}
        />
        <PasswordField
          label="Confirm new password"
          autoComplete="new-password"
          value={verifyNewPassword}
          onChange={(e) => setVerifyNewPassword(e.target.value)}
          error={(mismatch ? errorMessage : "") || undefined}
        />
      </form>
    </Dialog>
  );
};

export default SettingsChangePasswordPopup;
