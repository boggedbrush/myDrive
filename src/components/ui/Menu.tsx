/**
 * Menu / MenuItem / MenuDivider / MenuLabel - Drive-style menus.
 *
 * Dropdown anchored to a button (useMenu wires open state + anchor ref):
 *   const menu = useMenu();
 *   <IconButton ref={menu.anchorRef} icon="settings" label="Settings"
 *     onClick={menu.toggle} aria-haspopup="menu" aria-expanded={menu.open} />
 *   <Menu {...menu.props} aria-label="Settings">
 *     <MenuItem icon="settings" onSelect={...}>Settings</MenuItem>
 *     <MenuDivider />
 *     <MenuItem icon="dark-mode" submenu={<MenuItem checked>Dark</MenuItem>}>Theme</MenuItem>
 *   </Menu>
 *
 * Context menu at the pointer:
 *   onContextMenu={(e) => { e.preventDefault(); menu.openAt(e.clientX, e.clientY); }}
 *
 * Behaviour: portal + fixed positioning that flips/clamps inside the viewport,
 * closes on outside pointerdown, Escape, Tab or item selection (keepOpen to
 * opt out), Arrow/Home/End/type-ahead navigation, ArrowRight/ArrowLeft for
 * submenus, focus returns to the anchor on close.
 */
import {
  ButtonHTMLAttributes,
  createContext,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import classNames from "classnames";
import Icon, { IconName } from "./Icon/Icon";
import { AnchorRect, computePosition, Placement, pointRect } from "./utils/position";

export type MenuCloseReason = "escape" | "outside" | "select" | "tab" | "parent";

export interface MenuProps {
  open: boolean;
  onClose: (reason: MenuCloseReason) => void;
  /** Element the menu is attached to (dropdown). */
  anchorEl?: HTMLElement | null;
  /** Viewport point to open at (context menu). Takes precedence over anchorEl. */
  anchorPoint?: { x: number; y: number } | null;
  placement?: Placement;
  /** Gap between anchor and menu in px. Default 4 (0 for points). */
  offset?: number;
  minWidth?: number;
  width?: number;
  maxHeight?: number;
  /** "menu" focuses the container (mouse open), "first" the first item (keyboard open). */
  initialFocus?: "menu" | "first";
  /** Return focus to the anchor when closed. Default true. */
  restoreFocus?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  id?: string;
  children: ReactNode;
  /** Internal: rendered inside a parent menu as a submenu. */
  nested?: boolean;
}

interface MenuContextValue {
  menuId: string;
  closeAll: (reason: MenuCloseReason) => void;
  openSubmenu: string | null;
  setOpenSubmenu: (id: string | null) => void;
  closeSelf: () => void;
  nested: boolean;
}

const MenuContext = createContext<MenuContextValue | null>(null);

const ITEM_SELECTOR = (menuId: string) =>
  `[data-menu-owner="${menuId}"]:not([aria-disabled="true"])`;

export const Menu = ({
  open,
  onClose,
  anchorEl,
  anchorPoint,
  placement,
  offset,
  minWidth = 200,
  width,
  maxHeight,
  initialFocus = "menu",
  restoreFocus = true,
  className,
  children,
  nested = false,
  id,
  ...aria
}: MenuProps) => {
  const menuId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const parent = useContext(MenuContext);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const typeahead = useRef({ text: "", time: 0 });
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const resolvedPlacement: Placement =
    placement || (nested ? "right-start" : "bottom-start");

  const getAnchorRect = useCallback((): AnchorRect | null => {
    if (anchorPoint) return pointRect(anchorPoint.x, anchorPoint.y);
    if (anchorEl) return anchorEl.getBoundingClientRect();
    return null;
  }, [anchorEl, anchorPoint]);

  const reposition = useCallback(() => {
    const el = ref.current;
    const rect = getAnchorRect();
    if (!el || !rect) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const gap = offset ?? (anchorPoint || nested ? 0 : 4);
    setPos(computePosition(rect, size, resolvedPlacement, gap));
  }, [getAnchorRect, offset, anchorPoint, nested, resolvedPlacement]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      setOpenSubmenu(null);
      return;
    }
    reposition();
  }, [open, reposition]);

  // Keep the menu attached on resize/scroll; re-measure when content changes size.
  useEffect(() => {
    if (!open) return;
    const handler = () => reposition();
    window.addEventListener("resize", handler);
    window.addEventListener("scroll", handler, true);
    const observer =
      typeof ResizeObserver !== "undefined" && ref.current
        ? new ResizeObserver(handler)
        : null;
    if (observer && ref.current) observer.observe(ref.current);
    return () => {
      window.removeEventListener("resize", handler);
      window.removeEventListener("scroll", handler, true);
      observer?.disconnect();
    };
  }, [open, reposition]);

  // Initial focus + focus restore.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const menuNode = ref.current;
    const frame = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      const first = el.querySelector<HTMLElement>(ITEM_SELECTOR(menuId));
      if (initialFocus === "first" && first) first.focus();
      else el.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (!restoreFocus || nested) return;
      const target = anchorEl || previouslyFocused;
      // Only restore if focus was inside the menu (not moved elsewhere by a click).
      const active = document.activeElement;
      if (
        target &&
        typeof target.focus === "function" &&
        (!active || active === document.body || menuNode?.contains(active))
      ) {
        target.focus({ preventScroll: true });
      }
    };
  }, [open, initialFocus, menuId, restoreFocus, nested, anchorEl]);

  // Outside click (top-level menus only; submenus live inside the parent's DOM).
  useEffect(() => {
    if (!open || nested) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return; // the anchor's onClick toggles
      onCloseRef.current("outside");
    };
    const onBlur = () => onCloseRef.current("outside");
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, nested, anchorEl]);

  const closeAll = useCallback(
    (reason: MenuCloseReason) => {
      if (parent) parent.closeAll(reason);
      else onCloseRef.current(reason);
    },
    [parent]
  );

  const closeSelf = useCallback(() => onCloseRef.current("parent"), []);

  // Close this submenu and put focus back on the item that opened it.
  const closeToParent = () => {
    const trigger = ref.current?.parentElement?.querySelector<HTMLElement>(
      ":scope > .ui-menu__item"
    );
    trigger?.focus();
    parent?.setOpenSubmenu(null);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const items = Array.from(
      el.querySelectorAll<HTMLElement>(ITEM_SELECTOR(menuId))
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => {
      if (!items.length) return;
      items[(i + items.length) % items.length].focus();
    };

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        e.stopPropagation();
        focusAt(index + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        e.stopPropagation();
        focusAt(index === -1 ? items.length - 1 : index - 1);
        break;
      case "Home":
        e.preventDefault();
        e.stopPropagation();
        focusAt(0);
        break;
      case "End":
        e.preventDefault();
        e.stopPropagation();
        focusAt(items.length - 1);
        break;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        if (nested) closeToParent();
        else onCloseRef.current("escape");
        break;
      case "ArrowLeft":
        if (nested) {
          e.preventDefault();
          e.stopPropagation();
          closeToParent();
        }
        break;
      case "Tab":
        e.preventDefault();
        closeAll("tab");
        break;
      default:
        if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey) {
          const now = Date.now();
          const t = typeahead.current;
          t.text = now - t.time > 600 ? e.key.toLowerCase() : t.text + e.key.toLowerCase();
          t.time = now;
          const match = items.find((item) =>
            (item.textContent || "").trim().toLowerCase().startsWith(t.text)
          );
          if (match) {
            e.stopPropagation();
            match.focus();
          }
        }
    }
  };

  if (!open) return null;

  const menu = (
    <MenuContext.Provider
      value={{ menuId, closeAll, openSubmenu, setOpenSubmenu, closeSelf, nested }}
    >
      <div
        ref={ref}
        id={id}
        role="menu"
        tabIndex={-1}
        aria-orientation="vertical"
        className={classNames("ui-menu", { "ui-menu--nested": nested }, className)}
        data-visible={pos ? "true" : "false"}
        style={{
          top: pos?.top ?? -9999,
          left: pos?.left ?? -9999,
          minWidth,
          width,
          maxHeight,
        }}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        {...aria}
      >
        {children}
      </div>
    </MenuContext.Provider>
  );

  return nested ? menu : createPortal(menu, document.body);
};

export interface MenuItemProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onSelect"> {
  /** Leading icon name, or any node. */
  icon?: IconName | ReactNode;
  /** Trailing shortcut hint, e.g. "Ctrl+Alt+R". */
  shortcut?: string;
  /** Shows a check mark in the leading slot (menuitemcheckbox). */
  checked?: boolean;
  /** Reserve the leading icon slot when there is no icon. */
  inset?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Keep the menu open after selection. */
  keepOpen?: boolean;
  /** Children of a submenu; turns this item into a submenu trigger. */
  submenu?: ReactNode;
  onSelect?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  /** Secondary line under the label. */
  description?: ReactNode;
  children: ReactNode;
}

export const MenuItem = ({
  icon,
  shortcut,
  checked,
  inset,
  danger,
  disabled,
  keepOpen,
  submenu,
  onSelect,
  onClick,
  description,
  className,
  children,
  ...rest
}: MenuItemProps) => {
  const ctx = useContext(MenuContext);
  const itemId = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  const hasSubmenu = !!submenu;
  const submenuOpen = hasSubmenu && ctx?.openSubmenu === itemId;

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const openSub = (focusFirst: boolean) => {
    ctx?.setOpenSubmenu(itemId);
    if (focusFirst) {
      requestAnimationFrame(() => {
        const sub = ref.current?.parentElement?.querySelector<HTMLElement>(
          ".ui-menu--nested [role^='menuitem']:not([aria-disabled='true'])"
        );
        sub?.focus();
      });
    }
  };

  const handleClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (disabled) {
      e.preventDefault();
      return;
    }
    if (hasSubmenu) {
      openSub(e.detail === 0);
      return;
    }
    onClick?.(e);
    onSelect?.(e);
    if (!keepOpen) ctx?.closeAll("select");
  };

  const leading =
    checked !== undefined ? (
      <span className="ui-menu__leading">
        {checked && <Icon name="check" size={20} />}
      </span>
    ) : icon ? (
      <span className="ui-menu__leading">
        {typeof icon === "string" ? <Icon name={icon as IconName} size={20} /> : icon}
      </span>
    ) : inset ? (
      <span className="ui-menu__leading" />
    ) : null;

  return (
    <div className="ui-menu__item-wrap" role="none">
      <button
        ref={ref}
        type="button"
        role={checked !== undefined ? "menuitemcheckbox" : "menuitem"}
        aria-checked={checked !== undefined ? checked : undefined}
        aria-disabled={disabled || undefined}
        aria-haspopup={hasSubmenu ? "menu" : undefined}
        aria-expanded={hasSubmenu ? submenuOpen : undefined}
        tabIndex={-1}
        data-menu-owner={ctx?.menuId}
        className={classNames(
          "ui-menu__item",
          {
            "ui-menu__item--danger": danger,
            "ui-menu__item--disabled": disabled,
            "ui-menu__item--open": submenuOpen,
          },
          className
        )}
        onClick={handleClick}
        onMouseEnter={() => {
          window.clearTimeout(hoverTimer.current);
          if (disabled) return;
          ref.current?.focus({ preventScroll: true });
          hoverTimer.current = window.setTimeout(() => {
            if (hasSubmenu) ctx?.setOpenSubmenu(itemId);
            else if (ctx?.openSubmenu) ctx.setOpenSubmenu(null);
          }, 120);
        }}
        onMouseLeave={() => window.clearTimeout(hoverTimer.current)}
        onKeyDown={(e) => {
          if (hasSubmenu && (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            e.stopPropagation();
            openSub(true);
          }
        }}
        {...rest}
      >
        {leading}
        <span className="ui-menu__label">
          <span className="ui-menu__text">{children}</span>
          {description && <span className="ui-menu__description">{description}</span>}
        </span>
        {shortcut && <span className="ui-menu__shortcut">{shortcut}</span>}
        {hasSubmenu && (
          <span className="ui-menu__trailing">
            <Icon name="arrow-right" size={20} />
          </span>
        )}
      </button>
      {hasSubmenu && (
        <Menu
          open={submenuOpen}
          onClose={() => ctx?.setOpenSubmenu(null)}
          anchorEl={ref.current}
          nested
          restoreFocus={false}
        >
          {submenu}
        </Menu>
      )}
    </div>
  );
};

export const MenuDivider = () => (
  <div role="separator" className="ui-menu__divider" />
);

/** Non-interactive section label or header content inside a menu. */
export const MenuLabel = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <div role="presentation" className={classNames("ui-menu__label-row", className)}>
    {children}
  </div>
);

/**
 * State helper for menus.
 *   const menu = useMenu();
 *   <button ref={menu.anchorRef} onClick={menu.toggle} />  <Menu {...menu.props}>...</Menu>
 *   menu.openAt(x, y) for context menus.
 */
export const useMenu = <T extends HTMLElement = HTMLButtonElement>() => {
  const anchorRef = useRef<T>(null);
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [initialFocus, setInitialFocus] = useState<"menu" | "first">("menu");

  const openMenu = useCallback((event?: { detail?: number }) => {
    setPoint(null);
    // detail === 0 means the click came from the keyboard.
    setInitialFocus(event && event.detail === 0 ? "first" : "menu");
    setOpen(true);
  }, []);
  const openAt = useCallback((x: number, y: number) => {
    setPoint({ x, y });
    setInitialFocus("menu");
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(
    (event?: { detail?: number }) => {
      if (open) setOpen(false);
      else openMenu(event);
    },
    [open, openMenu]
  );

  return {
    open,
    anchorRef,
    openMenu,
    openAt,
    close,
    toggle,
    props: {
      open,
      onClose: close,
      anchorEl: anchorRef.current,
      anchorPoint: point,
      initialFocus,
    },
  };
};

export default Menu;
