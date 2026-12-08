/**
 * Theme module: light / dark / system.
 *
 *   import { useTheme, setThemePreference } from "../theme/theme";
 *   const { preference, resolvedTheme, setPreference } = useTheme();
 *   setPreference("dark"); // "light" | "dark" | "system"
 *
 * The preference is stored in localStorage under THEME_STORAGE_KEY. The
 * resolved theme is written to <html data-theme="light|dark"> (and the raw
 * preference to data-theme-preference). An inline script in index.html does
 * the same before first paint, so there is no flash; keep the two in sync.
 * initTheme() (called once from app.tsx) follows OS changes while the
 * preference is "system" and syncs other tabs.
 */
import { useCallback, useSyncExternalStore } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "theme-preference";
export const THEME_PREFERENCES: ThemePreference[] = ["light", "dark", "system"];

/** Browser chrome colour (meta theme-color) per resolved theme. */
const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#f8fafd",
  dark: "#1b1b1b",
};

const DARK_QUERY = "(prefers-color-scheme: dark)";

const listeners = new Set<() => void>();
let initialised = false;

const isPreference = (value: unknown): value is ThemePreference =>
  value === "light" || value === "dark" || value === "system";

export const getThemePreference = (): ThemePreference => {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
};

const systemPrefersDark = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia(DARK_QUERY).matches;

export const resolveTheme = (
  preference: ThemePreference = getThemePreference()
): ResolvedTheme => {
  if (preference === "system") return systemPrefersDark() ? "dark" : "light";
  return preference;
};

export const getResolvedTheme = (): ResolvedTheme => {
  const attr = document.documentElement.getAttribute("data-theme");
  return attr === "dark" || attr === "light" ? attr : resolveTheme();
};

const updateThemeColorMeta = (resolved: ResolvedTheme) => {
  document
    .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    .forEach((meta) => {
      // The two metas in index.html carry a media query each; pin both to the
      // active theme so an explicit override also recolours browser chrome.
      meta.setAttribute("content", THEME_COLORS[resolved]);
    });
};

/** Applies a preference to <html> without storing it. Returns the resolved theme. */
export const applyTheme = (
  preference: ThemePreference = getThemePreference()
): ResolvedTheme => {
  const resolved = resolveTheme(preference);
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-preference", preference);
  root.style.colorScheme = resolved;
  updateThemeColorMeta(resolved);
  return resolved;
};

const notify = () => listeners.forEach((listener) => listener());

/** Stores and applies a preference, and notifies every useTheme() consumer. */
export const setThemePreference = (preference: ThemePreference) => {
  try {
    if (preference === "system") {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    }
  } catch {
    // Storage may be unavailable (private mode); still apply for this session.
  }
  applyTheme(preference);
  notify();
};

/** Call once at startup. Safe to call more than once. */
export const initTheme = () => {
  applyTheme();
  if (initialised || typeof window === "undefined") return;
  initialised = true;

  window.matchMedia?.(DARK_QUERY).addEventListener?.("change", () => {
    if (getThemePreference() === "system") {
      applyTheme("system");
      notify();
    }
  });

  window.addEventListener("storage", (event) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      applyTheme();
      notify();
    }
  });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getSnapshot = () =>
  `${getThemePreference()}:${
    document.documentElement.getAttribute("data-theme") || resolveTheme()
  }`;

export const useTheme = () => {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => "system:light");
  const [preference, resolvedTheme] = snapshot.split(":") as [
    ThemePreference,
    ResolvedTheme,
  ];
  const setPreference = useCallback(
    (next: ThemePreference) => setThemePreference(next),
    []
  );
  return { preference, resolvedTheme, setPreference };
};
