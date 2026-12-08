/**
 * LazyBoundary - Suspense + error boundary for lazily loaded chunks.
 *
 *   // A whole page: full-viewport message with a Reload button.
 *   <LazyBoundary variant="page" fallback={<PageFallback />}>
 *     <SettingsPage />
 *   </LazyBoundary>
 *
 *   // A region inside the shell (the media gallery): the message replaces it.
 *   <LazyBoundary variant="region" fallback={<MediaFallback />}>...
 *
 *   // An overlay that opens on demand: a spinner while loading, and a small
 *   // dialog with Reload / Close if the chunk cannot be fetched.
 *   <LazyBoundary variant="overlay" onDismiss={closeShare}>
 *     <SharePopup />
 *   </LazyBoundary>
 *
 * Why it fails: the device is offline, or the tab is older than the last
 * deploy and its hashed chunk is gone. Reloading fetches the current app.
 */
import { Component, ErrorInfo, ReactNode, Suspense } from "react";
import { Button, CircularProgress, Dialog, Icon } from "../ui";

interface LazyBoundaryProps {
  children: ReactNode;
  variant?: "page" | "region" | "overlay";
  /** Shown while the chunk loads. Overlays default to a centred spinner. */
  fallback?: ReactNode;
  /** Overlays: called by the error dialog's Close button. */
  onDismiss?: () => void;
}

interface LazyBoundaryState {
  failed: boolean;
}

const reload = () => window.location.reload();

export const PageFallback = () => (
  <div className="lazy-fallback lazy-fallback--page" role="status">
    <CircularProgress size={48} aria-label="Loading" />
  </div>
);

/** The public download page is always dark, so its loading state is too. */
export const PublicFallback = () => (
  <div
    className="lazy-fallback lazy-fallback--page lazy-fallback--public"
    role="status"
  >
    <CircularProgress size={48} aria-label="Loading" />
  </div>
);

export const OverlayFallback = () => (
  <div className="lazy-fallback lazy-fallback--overlay" role="status">
    <CircularProgress size={48} aria-label="Loading" />
  </div>
);

class LazyBoundary extends Component<LazyBoundaryProps, LazyBoundaryState> {
  state: LazyBoundaryState = { failed: false };

  static getDerivedStateFromError(): LazyBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Failed to load part of the app", error, info.componentStack);
  }

  render() {
    const { variant = "region", fallback, onDismiss, children } = this.props;

    if (this.state.failed) {
      if (variant === "overlay") {
        return (
          <Dialog
            open
            onClose={onDismiss ?? reload}
            title="Couldn&rsquo;t load this"
            description="You may be offline, or myDrive was updated since this tab was opened. Reload to try again."
            actions={
              <>
                {onDismiss && (
                  <Button variant="text" onClick={onDismiss}>
                    Close
                  </Button>
                )}
                <Button variant="text" onClick={reload}>
                  Reload
                </Button>
              </>
            }
          />
        );
      }
      return (
        <div
          className={`lazy-fallback lazy-fallback--${variant} lazy-fallback--error`}
          role="alert"
        >
          <Icon name="error" size={48} />
          <h2 className="lazy-fallback__title">Couldn&rsquo;t load this page</h2>
          <p className="lazy-fallback__text">
            You may be offline, or myDrive was updated since this tab was
            opened. Reload to try again.
          </p>
          <Button variant="filled" onClick={reload}>
            Reload
          </Button>
        </div>
      );
    }

    return (
      <Suspense
        fallback={
          fallback ?? (variant === "overlay" ? <OverlayFallback /> : <PageFallback />)
        }
      >
        {children}
      </Suspense>
    );
  }
}

export default LazyBoundary;
