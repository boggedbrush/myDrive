/**
 * TextField - M3 outlined text field with floating label.
 *
 *   <TextField label="Folder name" value={name} onChange={e => setName(e.target.value)} />
 *   <TextField label="Password" type="password" error="Too short" />
 *   <TextField label="Search" leadingIcon="search" helperText="Press Enter" />
 *
 * All <input> props pass through; the ref is the <input>. The floating label
 * cuts the outline using --ui-field-bg (defaults to the surface colour; set it
 * on a parent if the field sits on another surface - Dialog does this).
 */
import { forwardRef, InputHTMLAttributes, ReactNode, useId } from "react";
import classNames from "classnames";
import Icon, { IconName } from "./Icon/Icon";

export interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label: string;
  /** Error message; also sets aria-invalid. */
  error?: string | boolean;
  helperText?: ReactNode;
  leadingIcon?: IconName;
  trailing?: ReactNode;
  fullWidth?: boolean;
  containerClassName?: string;
}

const TextField = forwardRef<HTMLInputElement, TextFieldProps>(
  (
    {
      label,
      error,
      helperText,
      leadingIcon,
      trailing,
      fullWidth = true,
      className,
      containerClassName,
      id,
      disabled,
      ...rest
    },
    ref
  ) => {
    const autoId = useId();
    const inputId = id || autoId;
    const helperId = `${inputId}-helper`;
    const message = typeof error === "string" ? error : helperText;

    return (
      <div
        className={classNames(
          "ui-textfield",
          {
            "ui-textfield--error": !!error,
            "ui-textfield--disabled": disabled,
            "ui-textfield--full": fullWidth,
            "ui-textfield--leading": !!leadingIcon,
          },
          containerClassName
        )}
      >
        <div className="ui-textfield__container">
          {leadingIcon && (
            <Icon name={leadingIcon} size={24} className="ui-textfield__icon" />
          )}
          <input
            ref={ref}
            id={inputId}
            className={classNames("ui-textfield__input", className)}
            placeholder=" "
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={message ? helperId : undefined}
            {...rest}
          />
          <label htmlFor={inputId} className="ui-textfield__label">
            {label}
          </label>
          {trailing && <span className="ui-textfield__trailing">{trailing}</span>}
        </div>
        {message && (
          <div id={helperId} className="ui-textfield__helper">
            {message}
          </div>
        )}
      </div>
    );
  }
);

TextField.displayName = "TextField";

export default TextField;
