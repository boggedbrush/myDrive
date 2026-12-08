/**
 * Checkbox - M3 checkbox (18px box in a 40px touch target with state layer).
 *
 *   <Checkbox checked={sel} onChange={e => setSel(e.target.checked)} aria-label="Select file" />
 *   <Checkbox label="Remember me" defaultChecked />
 *   <Checkbox indeterminate checked={false} onChange={...} aria-label="Select all" />
 *
 * Native <input type="checkbox"> underneath (forms + keyboard work as usual).
 */
import {
  forwardRef,
  InputHTMLAttributes,
  ReactNode,
  useEffect,
  useRef,
} from "react";
import classNames from "classnames";
import Icon from "./Icon/Icon";
import { mergeRefs } from "./utils/refs";

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: ReactNode;
  indeterminate?: boolean;
}

const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ label, indeterminate = false, className, disabled, ...rest }, ref) => {
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
      if (inputRef.current) inputRef.current.indeterminate = indeterminate;
    }, [indeterminate]);

    return (
      <label
        className={classNames(
          "ui-checkbox",
          { "ui-checkbox--disabled": disabled },
          className
        )}
      >
        <span className="ui-checkbox__target">
          <input
            ref={mergeRefs(inputRef, ref)}
            type="checkbox"
            className="ui-checkbox__input"
            disabled={disabled}
            {...rest}
          />
          <span className="ui-checkbox__box" aria-hidden="true">
            <Icon name="check" size={18} className="ui-checkbox__check" />
            <span className="ui-checkbox__dash" />
          </span>
        </span>
        {label && <span className="ui-checkbox__label">{label}</span>}
      </label>
    );
  }
);

Checkbox.displayName = "Checkbox";

export default Checkbox;
