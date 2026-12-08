import { useEffect, useRef, useState } from "react";

/**
 * Watches a sentinel element at the end of a scrolling list.
 * `reachedIntersect` is true while the sentinel is visible; `onReach` (optional)
 * fires each time it becomes visible.
 */
export const useInfiniteScroll = (
  options: { onReach?: () => void; rootMargin?: string } = {}
) => {
  const [reachedIntersect, setReachedIntersect] = useState(false);
  const observer = useRef<IntersectionObserver | undefined>(undefined);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const onReachRef = useRef(options.onReach);
  onReachRef.current = options.onReach;
  const { rootMargin } = options;

  useEffect(() => {
    observer.current?.disconnect();
    observer.current = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setReachedIntersect(visible);
        if (visible) onReachRef.current?.();
      },
      { root: null, rootMargin, threshold: 0 }
    );
    if (sentinelRef.current) observer.current.observe(sentinelRef.current);

    return () => observer.current?.disconnect();
  }, [rootMargin]);

  return { reachedIntersect, sentinelRef, observer };
};
