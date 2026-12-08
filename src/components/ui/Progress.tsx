/**
 * LinearProgress / CircularProgress - M3 progress indicators.
 *
 *   <LinearProgress />                       // indeterminate
 *   <LinearProgress value={42} />            // 0-100
 *   <CircularProgress size={48} />           // indeterminate spinner
 *   <CircularProgress size={20} strokeWidth={3} value={75} />
 */
import classNames from "classnames";

export interface LinearProgressProps {
  /** 0-100; omit for indeterminate. */
  value?: number;
  className?: string;
  "aria-label"?: string;
  /** Use error colour. */
  error?: boolean;
}

export const LinearProgress = ({
  value,
  className,
  error,
  "aria-label": ariaLabel = "Loading",
}: LinearProgressProps) => {
  const indeterminate = value === undefined;
  const clamped = Math.max(0, Math.min(100, value || 0));
  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(clamped)}
      className={classNames(
        "ui-linear-progress",
        {
          "ui-linear-progress--indeterminate": indeterminate,
          "ui-linear-progress--error": error,
        },
        className
      )}
    >
      {indeterminate ? (
        <span className="ui-linear-progress__bar" />
      ) : (
        <span
          className="ui-linear-progress__bar"
          style={{ width: `${clamped}%` }}
        />
      )}
    </div>
  );
};

export interface CircularProgressProps {
  size?: number;
  strokeWidth?: number;
  /** 0-100; omit for indeterminate. */
  value?: number;
  className?: string;
  "aria-label"?: string;
}

export const CircularProgress = ({
  size = 48,
  strokeWidth = 4,
  value,
  className,
  "aria-label": ariaLabel = "Loading",
}: CircularProgressProps) => {
  const indeterminate = value === undefined;
  const r = (size - strokeWidth) / 2;
  const clamped = Math.max(0, Math.min(100, value || 0));
  return (
    <span
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(clamped)}
      className={classNames(
        "ui-circular-progress",
        { "ui-circular-progress--indeterminate": indeterminate },
        className
      )}
      style={{ width: size, height: size }}
    >
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        {!indeterminate && (
          <circle
            className="ui-circular-progress__track"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={strokeWidth}
          />
        )}
        <circle
          className="ui-circular-progress__indicator"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={indeterminate ? undefined : 100}
          strokeDashoffset={indeterminate ? undefined : 100 - clamped}
        />
      </svg>
    </span>
  );
};
