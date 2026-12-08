import { ReactNode, useId } from "react";
import classNames from "classnames";
import { Icon } from "../ui";
import type { IconName } from "../ui";

/** A titled group of settings rows (Drive's settings content column). */
export const SettingsGroup = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => {
  const id = useId();
  return (
    <section className="settings-group" aria-labelledby={id}>
      <h3 id={id} className="settings-group__title">
        {title}
      </h3>
      <div className="settings-group__rows">{children}</div>
    </section>
  );
};

/** One setting: label, description, and the control on the right (below on mobile). */
export const SettingsRow = ({
  label,
  description,
  htmlFor,
  stacked = false,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  /** Put the control under the text at every width (wide controls). */
  stacked?: boolean;
  children: ReactNode;
}) => (
  <div className={classNames("settings-row", { "settings-row--stacked": stacked })}>
    <div className="settings-row__copy">
      <label className="settings-row__label" htmlFor={htmlFor}>
        {label}
      </label>
      {description && <p className="settings-row__description">{description}</p>}
    </div>
    <div className="settings-row__control">{children}</div>
  </div>
);

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

/** Radio-group segmented control (M3 segmented button, single select). */
export const SegmentedControl = <T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  label: string;
}) => (
  <div className="settings-segmented" role="radiogroup" aria-label={label}>
    {options.map((option) => {
      const selected = option.value === value;
      return (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={selected}
          className={classNames("settings-segmented__item", {
            "settings-segmented__item--selected": selected,
          })}
          onClick={() => onChange(option.value)}
        >
          {selected ? (
            <Icon name="check" size={18} />
          ) : (
            option.icon && <Icon name={option.icon} size={18} />
          )}
          <span>{option.label}</span>
        </button>
      );
    })}
  </div>
);
