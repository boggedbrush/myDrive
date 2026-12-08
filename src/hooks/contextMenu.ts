import { useRef, useState } from "react";

export const useContextMenu = () => {
  const [contextData, setContextData] = useState({
    selected: false,
    X: 0,
    Y: 0,
  });
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onContextMenu = (e: {
    clientX: number;
    clientY: number;
    stopPropagation?: () => void;
    preventDefault?: () => void;
  }) => {
    e.stopPropagation?.();
    e.preventDefault?.();

    const X = e.clientX;
    const Y = e.clientY;

    setContextData({
      ...contextData,
      selected: true,
      X,
      Y,
    });
  };

  const closeContextMenu = () => {
    setContextData({
      ...contextData,
      selected: false,
      X: 0,
      Y: 0,
    });
  };

  /** Long press opens the menu; `onOpen` runs just before (e.g. to select the item). */
  const onTouchStart = (e: React.TouchEvent, onOpen?: () => void) => {
    const touches = e.touches[0];
    const X = touches.clientX;
    const Y = touches.clientY;

    if (contextData.selected) return;

    timeoutRef.current = setTimeout(() => {
      onOpen?.();
      setContextData({
        ...contextData,
        selected: true,
        X,
        Y,
      });
    }, 500);
  };

  const onTouchMove = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
  };

  const onTouchEnd = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
  };

  const clickStopPropagation = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
  };

  return {
    ...contextData,
    onContextMenu,
    closeContextMenu,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    clickStopPropagation,
  };
};
