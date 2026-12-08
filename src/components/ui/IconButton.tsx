/**
 * IconButton - 40px circular icon button with M3 state layer and tooltip.
 *
 *   <IconButton icon="settings" label="Settings" onClick={...} />
 *   <IconButton icon="close" label="Close" size="sm" tooltip={false} />
 *   <IconButton icon="grid-view" label="Grid layout" selected variant="tonal" />
 *
 * `label` is the accessible name and the tooltip text (override with
 * `tooltip`, or `tooltip={false}` to hide). Forwards its ref to the <button>,
 * so it can anchor a Menu.
 */
import { ButtonHTMLAttributes, forwardRef, ReactNode } from "react";
import classNames from "classnames";
import Icon, { IconName } from "./Icon/Icon";
import Tooltip from "./Tooltip";
import { Placement } from "./utils/position";

export interface IconButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  /** Accessible name; also the default tooltip. */
  label: string;
  tooltip?: ReactNode | false;
  tooltipPlacement?: Placement;
  /** sm = 32px, md = 40px (default), lg = 48px */
  size?: "sm" | "md" | "lg";
  variant?: "standard" | "filled" | "tonal" | "outlined";
  selected?: boolean;
  /** Use the filled icon variant (also used automatically when selected). */
  filledIcon?: boolean;
  iconSize?: number;
  children?: ReactNode;
}

const ICON_SIZES = { sm: 20, md: 24, lg: 24 };

const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      icon,
      label,
      tooltip,
      tooltipPlacement = "bottom",
      size = "md",
      variant = "standard",
      selected = false,
      filledIcon,
      iconSize,
      className,
      children,
      type = "button",
      ...rest
    },
    ref
  ) => {
    const button = (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        className={classNames(
          "ui-icon-button",
          `ui-icon-button--${size}`,
          `ui-icon-button--${variant}`,
          { "ui-icon-button--selected": selected },
          className
        )}
        {...rest}
      >
        {icon ? (
          <Icon
            name={icon}
            size={iconSize || ICON_SIZES[size]}
            filled={filledIcon ?? selected}
          />
        ) : (
          children
        )}
      </button>
    );

    if (tooltip === false) return button;
    return (
      <Tooltip label={tooltip ?? label} placement={tooltipPlacement}>
        {button}
      </Tooltip>
    );
  }
);

IconButton.displayName = "IconButton";

export default IconButton;
