import React from "react";
import { useNavigate, useParams } from "react-router";
import { useState } from "react";
import { resetPasswordAPI } from "../../api/userAPI";
import { AxiosError } from "axios";
import { apiErrorMessage } from "../../utils/apiError";
import { Button, Icon, SnackbarContainer, showSnackbar } from "../ui";
import { AuthCard, AuthStatus, PasswordField } from "../LoginPage/AuthCard";

const ResetPasswordPage = () => {
  const token = useParams().token!;
  const [password, setPassword] = useState("");
  const [verifyPassword, setVerifyPassword] = useState("");
  const [loadingLogin, setLoadingLogin] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  const errorMessage = (() => {
    if (password.length === 0) {
      return "";
    }

    if (password.length < 6) {
      return "Password must be at least 6 characters";
    } else if (password.length > 256) {
      return "Password must be less than 256 characters";
    }

    if (
      password.length &&
      verifyPassword.length &&
      password !== verifyPassword
    ) {
      return "Passwords do not match";
    }

    return "";
  })();

  const isSubmitDisabled =
    !password.length || password !== verifyPassword || errorMessage;

  const onSubmit = async (e: React.FormEvent) => {
    try {
      e.preventDefault();
      setLoadingLogin(true);
      setError("");
      await resetPasswordAPI(password, token);
      showSnackbar("Password changed");
      setDone(true);
      setTimeout(() => {
        navigate("/");
      }, 1500);
    } catch (e) {
      if (
        e instanceof AxiosError &&
        [401, 403].includes(e.response?.status || 0)
      ) {
        setError("This reset link has expired or was already used. Request a new one from the sign-in page.");
      } else if (e instanceof AxiosError && e.response?.status === 429) {
        setError(apiErrorMessage(e, ""));
      } else {
        setError("Couldn\u2019t reset the password. Try again.");
      }
      console.log("Reset Password Error", e);
      setLoadingLogin(false);
    }
  };

  const tokenInvalid = error === "Invalid token error";
  const passwordError = errorMessage.startsWith("Passwords")
    ? ""
    : errorMessage;
  const verifyError = errorMessage.startsWith("Passwords") ? errorMessage : "";

  return (
    <>
      <AuthCard
        title="Reset password"
        subtitle="Choose a new password for your myDrive account"
        loading={loadingLogin && !done}
      >
        {done ? (
          <AuthStatus
            tone="success"
            icon="check-circle"
            title="Password reset"
            text="Your password has been changed. Taking you back to sign in."
          >
            <Button onClick={() => navigate("/")}>Back to sign in</Button>
          </AuthStatus>
        ) : tokenInvalid ? (
          <AuthStatus
            tone="error"
            icon="error"
            title="This reset link is no longer valid"
            text="The link may have expired or already been used. Request a new one from the sign-in page."
          >
            <Button onClick={() => navigate("/")}>Back to sign in</Button>
          </AuthStatus>
        ) : (
          <form onSubmit={onSubmit} className="auth-form" noValidate>
            <PasswordField
              label="New password"
              autoComplete="new-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={passwordError || undefined}
              helperText="Use at least 6 characters"
            />
            <PasswordField
              label="Confirm password"
              autoComplete="new-password"
              value={verifyPassword}
              onChange={(e) => setVerifyPassword(e.target.value)}
              error={verifyError || undefined}
            />
            {error && (
              <p className="auth-form__error" role="alert">
                <Icon name="error" size={18} filled />
                {error}
              </p>
            )}
            <div className="auth-form__actions">
              <Button variant="text" onClick={() => navigate("/")}>
                Back to sign in
              </Button>
              <Button
                type="submit"
                disabled={!!isSubmitDisabled || loadingLogin}
              >
                Reset password
              </Button>
            </div>
          </form>
        )}
      </AuthCard>
      <SnackbarContainer />
    </>
  );
};

export default ResetPasswordPage;
