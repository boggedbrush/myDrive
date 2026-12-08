import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import LoginPage from "../components/LoginPage/LoginPage";
import Homepage from "../components/Homepage/Homepage";
import PrivateRoute from "./PrivateRoute";
import DownloadPage from "../components/DownloadPage/DownloadPage";
import VerifyEmailPage from "../components/VerifyEmailPage/VerifyEmailPage";
import ResetPasswordPage from "../components/ResetPasswordPage/ResetPasswordPage";
import SettingsPage from "../components/SettingsPage/SettingsPage";
import { usePreferenceSetter } from "../hooks/preferenceSetter";
import useAccessTokenHandler from "../hooks/user";

/** Signed-in routes that all render the file browser shell. */
const BROWSER_ROUTES = [
  "/home",
  "/my-drive",
  "/recent",
  "/storage",
  "/folder/:id",
  "/search/:query",
  "/search-trash/:query",
  "/media",
  "/search-media/:query",
  "/trash",
  "/folder-trash/:id",
];

const AppRouter = () => {
  usePreferenceSetter();
  useAccessTokenHandler();

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        {BROWSER_ROUTES.map((path) => (
          <Route
            key={path}
            path={path}
            element={
              <PrivateRoute>
                <Homepage />
              </PrivateRoute>
            }
          />
        ))}
        <Route
          path="/public-download/:id/:tempToken"
          element={<DownloadPage />}
        />
        <Route path="/verify-email/:token" element={<VerifyEmailPage />} />
        <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
        <Route
          path="/settings"
          element={
            <PrivateRoute>
              <SettingsPage />
            </PrivateRoute>
          }
        />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    </BrowserRouter>
  );
};

export default AppRouter;
