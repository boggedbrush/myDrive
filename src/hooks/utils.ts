import { useCallback, useEffect, useRef } from "react";
import { useLocation } from "react-router";

export const useUtils = () => {
  const location = useLocation();

  const isHome = location.pathname === "/home";

  const isMyDrive = location.pathname === "/my-drive";

  const isRecent = location.pathname === "/recent";

  const isStorage = location.pathname === "/storage";

  const isTrash =
    location.pathname === "/trash" ||
    location.pathname.includes("/folder-trash") ||
    location.pathname.includes("/search-trash");

  const isMedia =
    location.pathname === "/media" ||
    location.pathname.includes("/search-media");

  const isSettings = location.pathname === "/settings";

  const isHomeFolder = location.pathname.includes("/folder/");

  const isSearch = location.pathname.includes("/search/");

  return {
    isHome,
    isMyDrive,
    isRecent,
    isStorage,
    isTrash,
    isMedia,
    isSettings,
    isHomeFolder,
    isSearch,
  };
};

export const useClickOutOfBounds = (
  outOfBoundsCallback: (e: MouseEvent | TouchEvent) => void,
  shouldCheck = true
) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const outOfBoundsClickCheck = useCallback(
    (e: MouseEvent | TouchEvent) => {
      if (
        wrapperRef?.current &&
        !wrapperRef.current.contains(e.target as Node)
      ) {
        outOfBoundsCallback(e);
      }
    },
    [outOfBoundsCallback]
  );

  useEffect(() => {
    if (shouldCheck) {
      document.addEventListener("mousedown", outOfBoundsClickCheck);
      document.addEventListener("touchstart", outOfBoundsClickCheck);
    } else {
      document.removeEventListener("mousedown", outOfBoundsClickCheck);
      document.removeEventListener("touchstart", outOfBoundsClickCheck);
    }
    return () => {
      if (shouldCheck) {
        document.removeEventListener("mousedown", outOfBoundsClickCheck);
        document.removeEventListener("touchstart", outOfBoundsClickCheck);
      }
    };
  }, [outOfBoundsCallback, outOfBoundsClickCheck, shouldCheck]);

  return {
    wrapperRef,
  };
};
