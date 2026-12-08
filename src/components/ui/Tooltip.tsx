/**
 * Tooltip - Drive's small dark label shown on hover (after a delay) and on
 * keyboard focus. Wrap exactly one focusable element:
 *
 *   <Tooltip label="Settings"><button aria-label="Settings">...</button></Tooltip>
 *   <Tooltip label="Details" placement="top" delay={0}>...</Tooltip>
 *
 * The tooltip is visual only by default (pair it with aria-label); pass
 * `describe` to also link it with aria-describedby. IconButton uses this.
 */
import {
  cloneElement,
  isValidElement,
  ReactElement,
  ReactNode,
  Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { computePosition, Placement } from "./utils/position";
import { mergeRefs } from "./utils/refs";

export interface TooltipProps {
  label: ReactNode;
  children: ReactElement;
  placement?: Placement;
  /** Hover delay in ms before showing. Default 500. */
  delay?: number;
  /** Link the tooltip to the child with aria-describedby. */
  describe?: boolean;
  disabled?: boolean;
}

type ChildProps = {
  ref?: Ref<HTMLElement>;
  onMouseEnter?: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (e: React.MouseEvent<HTMLElement>) => void;
  onFocus?: (e: React.FocusEvent<HTMLElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLElement>) => void;
  onPointerDown?: (e: React.PointerEvent<HTMLElement>) => void;
  "aria-describedby"?: string;
};

const Tooltip = ({
  label,
  children,
  placement = "bottom",
  delay = 500,
  describe = false,
  disabled = false,
}: TooltipProps) => {
  const id = useId();
  const anchorRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  }, []);

  const show = useCallback(
    (wait: number) => {
      if (disabled || !label) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setOpen(true), wait);
    },
    [disabled, label]
  );

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (disabled) hide();
  }, [disabled, hide]);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !tipRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const tip = tipRef.current.getBoundingClientRect();
    setPos(
      computePosition(
        rect,
        { width: tip.width, height: tip.height },
        placement,
        8
      )
    );
  }, [open, placement, label]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, true);
    };
  }, [open, hide]);

  if (!isValidElement<ChildProps>(children)) return children;
  const childProps = children.props;

  const trigger = cloneElement(children, {
    ref: mergeRefs(anchorRef, childProps.ref),
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(e);
      show(delay);
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(e);
      if (e.currentTarget.matches?.(":focus-visible")) show(0);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(e);
      hide();
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      childProps.onPointerDown?.(e);
      hide();
    },
    "aria-describedby":
      describe && open
        ? [childProps["aria-describedby"], id].filter(Boolean).join(" ")
        : childProps["aria-describedby"],
  });

  return (
    <>
      {trigger}
      {open &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            className="ui-tooltip"
            data-visible={pos ? "true" : "false"}
            style={pos ? { top: pos.top, left: pos.left } : undefined}
          >
            {label}
          </div>,
          document.body
        )}
    </>
  );
};

export default Tooltip;
