/**
 * Skeleton - shimmering placeholder for loading states.
 *
 *   <Skeleton width={160} />                       // one text line
 *   <Skeleton variant="text" lines={3} />          // paragraph (last line shorter)
 *   <Skeleton variant="circle" width={32} height={32} />
 *   <Skeleton variant="rounded" height={160} />    // card / thumbnail
 */
import classNames from "classnames";
import { CSSProperties } from "react";

export interface SkeletonProps {
  variant?: "text" | "rect" | "rounded" | "circle";
  width?: number | string;
  height?: number | string;
  lines?: number;
  className?: string;
  style?: CSSProperties;
}

const Skeleton = ({
  variant = "text",
  width,
  height,
  lines = 1,
  className,
  style,
}: SkeletonProps) => {
  if (variant === "text" && lines > 1) {
    return (
      <span className={classNames("ui-skeleton-lines", className)} style={{ width, ...style }} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => (
          <span
            key={i}
            className="ui-skeleton ui-skeleton--text"
            style={{ width: i === lines - 1 ? "60%" : "100%", height }}
          />
        ))}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={classNames("ui-skeleton", `ui-skeleton--${variant}`, className)}
      style={{ width, height, ...style }}
    />
  );
};

export default Skeleton;
