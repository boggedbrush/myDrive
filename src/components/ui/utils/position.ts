/**
 * Viewport-aware placement for floating UI (menus, tooltips).
 * computePosition() returns fixed-position top/left for a floating box of
 * the given size next to an anchor rect, flipping to the other side when it
 * would overflow, then clamping inside the viewport with an 8px margin.
 */
export type Placement =
  | "bottom-start"
  | "bottom-end"
  | "bottom"
  | "top-start"
  | "top-end"
  | "top"
  | "right-start"
  | "left-start";

export interface AnchorRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export const VIEWPORT_MARGIN = 8;

export const pointRect = (x: number, y: number): AnchorRect => ({
  top: y,
  bottom: y,
  left: x,
  right: x,
  width: 0,
  height: 0,
});

export const computePosition = (
  anchor: AnchorRect,
  size: { width: number; height: number },
  placement: Placement = "bottom-start",
  offset = 4
) => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const m = VIEWPORT_MARGIN;
  let top = 0;
  let left = 0;
  const [side, align = "center"] = placement.split("-") as [
    "top" | "bottom" | "left" | "right",
    "start" | "end" | "center" | undefined,
  ];

  if (side === "bottom" || side === "top") {
    const below = anchor.bottom + offset;
    const above = anchor.top - offset - size.height;
    if (side === "bottom") {
      top = below + size.height > vh - m && above >= m ? above : below;
    } else {
      top = above < m && below + size.height <= vh - m ? below : above;
    }
    if (align === "start") left = anchor.left;
    else if (align === "end") left = anchor.right - size.width;
    else left = anchor.left + anchor.width / 2 - size.width / 2;
    // Flip horizontal alignment if it would overflow.
    if (align === "start" && left + size.width > vw - m) {
      left = anchor.right - size.width;
    } else if (align === "end" && left < m) {
      left = anchor.left;
    }
  } else {
    const right = anchor.right + offset;
    const leftSide = anchor.left - offset - size.width;
    if (side === "right") {
      left = right + size.width > vw - m && leftSide >= m ? leftSide : right;
    } else {
      left = leftSide < m && right + size.width <= vw - m ? right : leftSide;
    }
    top = anchor.top;
    if (top + size.height > vh - m) top = anchor.bottom - size.height;
  }

  left = Math.min(Math.max(m, left), Math.max(m, vw - m - size.width));
  top = Math.min(Math.max(m, top), Math.max(m, vh - m - size.height));
  return { top: Math.round(top), left: Math.round(left) };
};
