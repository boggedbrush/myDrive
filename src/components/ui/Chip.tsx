/**
 * Chip - Drive filter chip (32px, 8px radius) with optional dropdown caret,
 * selected state and clear button.
 *
 *   <Chip label="Type" dropdown onClick={openTypeMenu} />
 *   <Chip label="PDFs" icon="pdf" selected onClear={clearType} />
 *   <Chip label="Folders" selected onClick={toggle} />   // toggle chip
 *
 * The main button forwards its ref (use it as a Menu anchor).
 */
import { ButtonHTMLAttributes, forwardRef, ReactNode } from "react";
import classNames from "classnames";
import Icon, { IconName } from "./Icon/Icon";

export interface ChipProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: ReactNode;
  icon?: IconName | ReactNode;
  selected?: boolean;
  /** Show a trailing arrow_drop_down (chip opens a menu). */
  dropdown?: boolean;
  /** When selected, show an X that calls this. */
  onClear?: () => void;
  clearLabel?: string;
}

const Chip = forwardRef<HTMLButtonElement, ChipProps>(
  (
    {
      label,
      icon,
      selected = false,
      dropdown = false,
      onClear,
      clearLabel = "Clear filter",
      className,
      type = "button",
      ...rest
    },
    ref
  ) => {
    const showClear = selected && !!onClear;
    const leading =
      icon === undefined ? (
        selected && !dropdown ? <Icon name="check" size={18} /> : null
      ) : typeof icon === "string" ? (
        <Icon name={icon as IconName} size={18} />
      ) : (
        icon
      );

    return (
      <span
        className={classNames(
          "ui-chip",
          {
            "ui-chip--selected": selected,
            "ui-chip--has-leading": !!leading,
            "ui-chip--has-clear": showClear,
          },
          className
        )}
      >
        <button
          ref={ref}
          type={type}
          className="ui-chip__button"
          aria-pressed={dropdown ? undefined : selected}
          aria-haspopup={dropdown ? "menu" : undefined}
          {...rest}
        >
          {leading && <span className="ui-chip__leading">{leading}</span>}
          <span className="ui-chip__label">{label}</span>
          {dropdown && !showClear && (
            <Icon name="arrow-drop-down" size={18} className="ui-chip__caret" />
          )}
        </button>
        {showClear && (
          <button
            type="button"
            className="ui-chip__clear"
            aria-label={clearLabel}
            onClick={onClear}
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </span>
    );
  }
);

Chip.displayName = "Chip";

export default Chip;
