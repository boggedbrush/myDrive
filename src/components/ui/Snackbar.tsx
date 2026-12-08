/**
 * Snackbar - react-toastify configured as Drive's bottom-left dark snackbar.
 *
 * Mount once per page (Homepage and SettingsPage already do):
 *   <SnackbarContainer />
 * Show one (existing toast()/toast.promise() calls are styled too):
 *   showSnackbar("3 items moved to trash", { action: { label: "Undo", onClick: undo } });
 *   showSnackbar("Upload failed", { duration: 8000 });
 */
import { ReactNode } from "react";
import { Slide, toast, ToastContainer, ToastOptions } from "react-toastify";
import Icon from "./Icon/Icon";

const CloseButton = ({ closeToast }: { closeToast?: (e: React.MouseEvent<HTMLElement>) => void }) => (
  <button
    type="button"
    className="ui-snackbar__close"
    aria-label="Dismiss"
    onClick={(e) => closeToast?.(e)}
  >
    <Icon name="close" size={20} />
  </button>
);

export const SnackbarContainer = () => (
  <ToastContainer
    position="bottom-left"
    className="ui-snackbar-container"
    toastClassName="ui-snackbar"
    hideProgressBar
    closeOnClick={false}
    pauseOnFocusLoss={false}
    draggable={false}
    icon={false}
    transition={Slide}
    autoClose={5000}
    newestOnTop
    closeButton={CloseButton}
    limit={3}
  />
);

export interface SnackbarOptions {
  action?: { label: string; onClick: () => void };
  /** ms before auto-dismiss; false keeps it open. Default 5000. */
  duration?: number | false;
  id?: string;
}

export const showSnackbar = (message: ReactNode, options: SnackbarOptions = {}) => {
  const { action, duration = 5000, id } = options;
  const toastOptions: ToastOptions = { autoClose: duration, toastId: id };
  return toast(
    ({ closeToast }) => (
      <div className="ui-snackbar__content">
        <span className="ui-snackbar__message">{message}</span>
        {action && (
          <button
            type="button"
            className="ui-snackbar__action"
            onClick={() => {
              action.onClick();
              closeToast?.();
            }}
          >
            {action.label}
          </button>
        )}
      </div>
    ),
    toastOptions
  );
};

export const dismissSnackbar = (id?: string | number) => toast.dismiss(id);

export default SnackbarContainer;
