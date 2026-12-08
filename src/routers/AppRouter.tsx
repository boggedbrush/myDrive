import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import LoginPage from "../components/LoginPage/LoginPage";
import PrivateRoute from "./PrivateRoute";
import LazyBoundary, { PublicFallback } from "../components/LazyBoundary/LazyBoundary";
import lazyWithRetry from "../utils/lazyWithRetry";
import { usePreferenceSetter } from "../hooks/preferenceSetter";
import useAccessTokenHandler from "../hooks/user";

// Only the sign-in page ships in the entry chunk. Everything else loads when
// its route is visited, so a signed-out visitor never downloads the file
// browser, and the file list never downloads settings or the public pages.
const Homepage = lazyWithRetry(() => import("../components/Homepage/Homepage"));
const SettingsPage = lazyWithRetry(
  () => import("../components/SettingsPage/SettingsPage"),
);
const DownloadPage = lazyWithRetry(
  () => import("../components/DownloadPage/DownloadPage"),
);
const VerifyEmailPage = lazyWithRetry(
  () => import("../components/VerifyEmailPage/VerifyEmailPage"),
);
const ResetPasswordPage = lazyWithRetry(
  () => import("../components/ResetPasswordPage/ResetPasswordPage"),
);

// A returning user is most likely headed for the file browser: start fetching
// it now instead of after the session check finishes.
if (
  window.localStorage.getItem("hasPreviouslyLoggedIn") &&
  !/^\/(public-download|verify-email|reset-password)\//.test(
    window.location.pathname,
  )
) {
  import("../components/Homepage/Homepage").catch(() => {});
}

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
                <LazyBoundary variant="page">
                  <Homepage />
                </LazyBoundary>
              </PrivateRoute>
            }
          />
        ))}
        <Route
          path="/public-download/:id/:tempToken"
          element={
            <LazyBoundary variant="page" fallback={<PublicFallback />}>
              <DownloadPage />
            </LazyBoundary>
          }
        />
        <Route path="/verify-email/:token" element={
            <LazyBoundary variant="page">
              <VerifyEmailPage />
            </LazyBoundary>
          } />
        <Route path="/reset-password/:token" element={
            <LazyBoundary variant="page">
              <ResetPasswordPage />
            </LazyBoundary>
          } />
        <Route
          path="/settings"
          element={
            <PrivateRoute>
              <LazyBoundary variant="page">
                <SettingsPage />
              </LazyBoundary>
            </PrivateRoute>
          }
        />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    </BrowserRouter>
  );
};

export default AppRouter;
