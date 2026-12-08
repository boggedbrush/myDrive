/**
 * Button - M3 common button, Drive sizing (40px tall, pill shape).
 *
 *   <Button variant="filled" onClick={save}>Save</Button>
 *   <Button variant="text">Cancel</Button>
 *   <Button variant="tonal" icon="upload-file">Upload</Button>
 *   <Button variant="outlined" trailingIcon="arrow-drop-down" size="sm">Type</Button>
 *
 * Variants: filled (default) | tonal | outlined | text | elevated.
 * Forwards its ref to the <button>.
 */
import { ButtonHTMLAttributes, forwardRef } from "react";
import classNames from "classnames";
import Icon, { IconName } from "./Icon/Icon";

export type ButtonVariant = "filled" | "tonal" | "outlined" | "text" | "elevated";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** md = 40px (default), sm = 32px */
  size?: "sm" | "md";
  icon?: IconName;
  trailingIcon?: IconName;
  fullWidth?: boolean;
  /** Error colouring (destructive confirm buttons). */
  danger?: boolean;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "filled",
      size = "md",
      icon,
      trailingIcon,
      fullWidth = false,
      danger = false,
      className,
      children,
      type = "button",
      ...rest
    },
    ref
  ) => (
    <button
      ref={ref}
      type={type}
      className={classNames(
        "ui-button",
        `ui-button--${variant}`,
        `ui-button--${size}`,
        {
          "ui-button--full": fullWidth,
          "ui-button--danger": danger,
          "ui-button--has-icon": !!icon,
          "ui-button--has-trailing": !!trailingIcon,
        },
        className
      )}
      {...rest}
    >
      {icon && <Icon name={icon} size={18} />}
      <span className="ui-button__label">{children}</span>
      {trailingIcon && <Icon name={trailingIcon} size={18} />}
    </button>
  )
);

Button.displayName = "Button";

export default Button;
