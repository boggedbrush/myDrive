import React, { useEffect, useRef, useState } from "react";
import {
  createAccountAPI,
  getUserAPI,
  loginAPI,
  sendPasswordResetAPI,
} from "../../api/userAPI";
import { useLocation, useNavigate } from "react-router";
import { setUser } from "../../reducers/user";
import { useAppDispatch } from "../../hooks/store";
import { AxiosError } from "axios";
import { apiErrorMessage, errorStatus } from "../../utils/apiError";
import isEmail from "validator/es/lib/isEmail";
import { Button, CircularProgress, Icon, SnackbarContainer, TextField, showSnackbar } from "../ui";
import { AuthCard, PasswordField } from "./AuthCard";

const LoginPage = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verifyPassword, setVerifyPassword] = useState("");
  const [mode, setMode] = useState<"login" | "create" | "reset">("login");
  const [attemptingLogin, setAttemptingLogin] = useState(true);
  const [loadingLogin, setLoadingLogin] = useState(false);
  const [error, setError] = useState("");
  const dispatch = useAppDispatch();
  const location = useLocation();
  const navigate = useNavigate();
  const lastSentPassowordReset = useRef(0);

  const attemptLoginWithToken = async () => {
    setAttemptingLogin(true);

    try {
      const userResponse = await getUserAPI();

      const redirectPath = location.state?.from?.pathname || "/home";
      dispatch(setUser(userResponse));
      navigate(redirectPath);
      window.localStorage.setItem("hasPreviouslyLoggedIn", "true");
    } catch {
      setAttemptingLogin(false);
      if (window.localStorage.getItem("hasPreviouslyLoggedIn")) {
        setError("Your session expired. Sign in again.");
        window.localStorage.removeItem("hasPreviouslyLoggedIn");
      }
    }
  };

  const login = async () => {
    try {
      setLoadingLogin(true);
      const loginResponse = await loginAPI(email, password);
      window.localStorage.setItem("hasPreviouslyLoggedIn", "true");
      dispatch(setUser(loginResponse));
      navigate("/home");
      setLoadingLogin(false);
    } catch (e) {
      if (
        e instanceof AxiosError &&
        [400, 401].includes(e.response?.status || 0)
      ) {
        setError("Incorrect email or password");
      } else if (errorStatus(e) === 429) {
        setError(apiErrorMessage(e, ""));
      } else {
        setError("Couldn\u2019t sign in. Try again.");
      }
      console.log("Login Error", e);
      setLoadingLogin(false);
    }
  };

  const createAccount = async () => {
    try {
      setLoadingLogin(true);
      const createAccountResponse = await createAccountAPI(email, password);
      window.localStorage.setItem("hasPreviouslyLoggedIn", "true");

      if (createAccountResponse.emailSent) {
        showSnackbar("Verification email sent");
      }

      dispatch(setUser(createAccountResponse.user));
      navigate("/home");
      setLoadingLogin(false);
    } catch (e) {
      if (e instanceof AxiosError && e.response?.status === 409) {
        setError("An account with this email already exists");
      } else if (e instanceof AxiosError && e.response?.status === 400) {
        setError("Check the email address and password, then try again");
      } else if (errorStatus(e) === 429) {
        setError(apiErrorMessage(e, ""));
      } else {
        setError("Couldn\u2019t create the account. Try again.");
      }
      console.log("Create Account Error", e);
      setLoadingLogin(false);
    }
  };

  const resetPassword = async () => {
    try {
      const currentDate = Date.now();
      if (currentDate - lastSentPassowordReset.current < 1000 * 60 * 1) {
        showSnackbar("Wait a minute before sending another email");
        return;
      }

      lastSentPassowordReset.current = Date.now();

      setLoadingLogin(true);

      // The server answers the same whether or not an account uses the
      // address, so the message cannot say which.
      await sendPasswordResetAPI(email);
      showSnackbar("If an account uses this email, a reset link is on its way");

      setLoadingLogin(false);
    } catch (e) {
      console.log("Create Account Error", e);
      setLoadingLogin(false);
      if (errorStatus(e) === 429) {
        setError(apiErrorMessage(e, ""));
      } else if (e instanceof AxiosError && e.response?.status === 403) {
        setError("Password reset by email is not set up on this server");
      } else {
        setError("Couldn\u2019t send the reset email. Try again.");
      }
    }
  };

  const isSubmitDisabled = (() => {
    switch (mode) {
      case "login":
        return !email || !password;
      case "create":
        return !email || !password || !verifyPassword;
      case "reset":
        return !email;
      default:
        return false;
    }
  })();

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "login") {
      login();
    } else if (mode === "create") {
      createAccount();
    } else if (mode === "reset") {
      resetPassword();
    }
  };

  const validationError = (() => {
    if (mode === "login" || mode === "reset") return "";

    if (mode === "create") {
      if (password.length) {
        if (password.length < 6) {
          return "Password must be at least 6 characters";
        } else if (password.length > 256) {
          return "Password must be less than 256 characters";
        }
      }

      if (
        password.length &&
        verifyPassword.length &&
        password !== verifyPassword
      ) {
        return "Passwords do not match";
      }

      if (email.length) {
        const isValidEmail = isEmail(email);

        if (email.length < 3) {
          return "Email must be at least 3 characters";
        } else if (email.length > 320) {
          return "Email must be less than 320 characters";
        } else if (!isValidEmail) {
          return "Email is invalid";
        }
      }
    }

    return "";
  })();

  useEffect(() => {
    setError("");
  }, [email.length, password.length, verifyPassword.length]);

  useEffect(() => {
    const loggedIn = window.localStorage.getItem("hasPreviouslyLoggedIn");
    if (loggedIn === "true") {
      attemptLoginWithToken();
    } else {
      setAttemptingLogin(false);
    }
    // Mount only: try the saved session once when the sign-in page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchMode = (next: "login" | "create" | "reset") => {
    setMode(next);
    setError("");
  };

  // Which field a message belongs to, so it renders inline under that field.
  const fieldOf = (message: string): "email" | "password" | "verify" | "form" => {
    if (/passwords do not match/i.test(message)) return "verify";
    if (/email/i.test(message)) return "email";
    if (/password/i.test(message)) return "password";
    return "form";
  };
  const message = validationError || error;
  const loginFailed = mode === "login" && error === "Incorrect email or password";
  const messageField = message && !loginFailed ? fieldOf(message) : null;
  // "Incorrect email or password" is shown on the password field; both fields turn red.
  const fieldError = (field: "email" | "password" | "verify" | "form") =>
    messageField === field ? message : "";

  const copy = {
    login: { title: "Sign in", subtitle: "to continue to myDrive" },
    create: { title: "Create account", subtitle: "to start using myDrive" },
    reset: {
      title: "Reset password",
      subtitle: "Enter your email and we will send you a link to choose a new password",
    },
  }[mode];

  if (attemptingLogin) {
    return (
      <div className="auth-page auth-page--loading">
        <CircularProgress size={40} aria-label="Signing in" />
        <SnackbarContainer />
      </div>
    );
  }

  return (
    <>
      <AuthCard title={copy.title} subtitle={copy.subtitle} loading={loadingLogin}>
        <form onSubmit={onSubmit} className="auth-form" noValidate>
          <TextField
            label="Email address"
            type="email"
            name="email"
            autoComplete="username"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldError("email") || loginFailed}
          />

          {(mode === "login" || mode === "create") && (
            <PasswordField
              label="Password"
              name="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldError("password") || (loginFailed ? "Incorrect email or password" : undefined)}
              helperText={mode === "create" ? "Use at least 6 characters" : undefined}
            />
          )}

          {mode === "login" && (
            <div className="auth-form__row">
              <Button variant="text" onClick={() => switchMode("reset")}>
                Forgot password?
              </Button>
            </div>
          )}

          {mode === "create" && (
            <PasswordField
              label="Confirm password"
              name="verify-password"
              autoComplete="new-password"
              value={verifyPassword}
              onChange={(e) => setVerifyPassword(e.target.value)}
              error={fieldError("verify")}
            />
          )}

          {fieldError("form") && (
            <p className="auth-form__error" role="alert">
              <Icon name="error" size={18} filled />
              {fieldError("form")}
            </p>
          )}

          <div className="auth-form__actions">
            <Button
              variant="text"
              onClick={() => switchMode(mode === "login" ? "create" : "login")}
            >
              {mode === "login" ? "Create account" : mode === "create" ? "Sign in instead" : "Back to sign in"}
            </Button>
            <Button
              type="submit"
              variant="filled"
              disabled={isSubmitDisabled || loadingLogin || validationError !== ""}
            >
              {mode === "login" ? "Sign in" : mode === "create" ? "Create account" : "Send link"}
            </Button>
          </div>
        </form>
      </AuthCard>
      <SnackbarContainer />
    </>
  );
};

export default LoginPage;
