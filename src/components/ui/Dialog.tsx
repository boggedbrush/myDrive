/**
 * Dialog - modal with scrim, focus trap, Escape to close and focus restore.
 *
 *   <Dialog open={open} onClose={close} title="New folder"
 *     actions={<>
 *       <Button variant="text" onClick={close}>Cancel</Button>
 *       <Button variant="text" onClick={create}>Create</Button>
 *     </>}>
 *     <TextField label="Folder name" autoFocus />
 *   </Dialog>
 *
 * size: "sm" (default, 400px) | "md" (560px) | "lg" (800px) | "fullscreen".
 * Set initialFocusRef to choose the first focused element (default: first
 * focusable in the body, else the dialog itself).
 */
import {
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  RefObject,
  useEffect,
  useId,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import classNames from "classnames";
import IconButton from "./IconButton";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  /** Supporting text under the title. */
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  size?: "sm" | "md" | "lg" | "fullscreen";
  /** Show an X button in the title row. */
  showCloseButton?: boolean;
  /** Close when the scrim is clicked. Default true. */
  closeOnScrimClick?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  "aria-label"?: string;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const Dialog = ({
  open,
  onClose,
  title,
  description,
  actions,
  children,
  size = "sm",
  showCloseButton = false,
  closeOnScrimClick = true,
  initialFocusRef,
  className,
  ...aria
}: DialogProps) => {
  const titleId = useId();
  const descId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el || el.contains(document.activeElement)) return;
      const target =
        initialFocusRef?.current ||
        el.querySelector<HTMLElement>(`.ui-dialog__body ${FOCUSABLE.split(",").join(", .ui-dialog__body ")}`) ||
        el.querySelector<HTMLElement>(FOCUSABLE) ||
        el;
      target.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      previous?.focus?.({ preventScroll: true });
    };
  }, [open, initialFocusRef]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (e.key !== "Tab" || !ref.current) return;
    const nodes = Array.from(
      ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)
    ).filter((n) => n.offsetParent !== null || n === document.activeElement);
    if (!nodes.length) {
      e.preventDefault();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      className="ui-dialog-scrim"
      onMouseDown={(e) => {
        if (closeOnScrimClick && e.target === e.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={classNames("ui-dialog", `ui-dialog--${size}`, className)}
        onKeyDown={onKeyDown}
        {...aria}
      >
        {(title || showCloseButton) && (
          <div className="ui-dialog__header">
            {title && (
              <h2 id={titleId} className="ui-dialog__title">
                {title}
              </h2>
            )}
            {showCloseButton && (
              <IconButton
                icon="close"
                label="Close"
                className="ui-dialog__close"
                onClick={() => onCloseRef.current()}
              />
            )}
          </div>
        )}
        {description && (
          <p id={descId} className="ui-dialog__description">
            {description}
          </p>
        )}
        {children && <div className="ui-dialog__body">{children}</div>}
        {actions && <div className="ui-dialog__actions">{actions}</div>}
      </div>
    </div>,
    document.body
  );
};

export default Dialog;
