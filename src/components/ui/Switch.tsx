/**
 * Switch - M3 switch (52x32 track, handle grows when on, check icon).
 *
 *   <Switch checked={on} onChange={setOn} label="Load thumbnails" />
 *   <Switch checked={on} onChange={setOn} aria-label="Dark theme" />
 *
 * Renders <button role="switch" aria-checked>. With `label`, the label text
 * is clickable and sits before the switch (settings-row layout).
 */
import { ButtonHTMLAttributes, forwardRef, ReactNode, useId } from "react";
import classNames from "classnames";
import Icon from "./Icon/Icon";

export interface SwitchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
}

const Switch = forwardRef<HTMLButtonElement, SwitchProps>(
  ({ checked, onChange, label, description, className, disabled, ...rest }, ref) => {
    const id = useId();
    const control = (
      <button
        ref={ref}
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={classNames("ui-switch", { "ui-switch--on": checked }, label ? undefined : className)}
        onClick={() => onChange(!checked)}
        {...rest}
      >
        <span className="ui-switch__handle">
          {checked && <Icon name="check" size={16} />}
        </span>
      </button>
    );
    if (!label) return control;
    return (
      <div className={classNames("ui-switch-field", { "ui-switch-field--disabled": disabled }, className)}>
        <label htmlFor={id} className="ui-switch-field__text">
          <span className="ui-switch-field__label">{label}</span>
          {description && (
            <span className="ui-switch-field__description">{description}</span>
          )}
        </label>
        {control}
      </div>
    );
  }
);

Switch.displayName = "Switch";

export default Switch;
