import classNames from "classnames";
import { useTheme } from "../../theme/theme";
import type { ThemePreference } from "../../theme/theme";
import { SettingsGroup, SettingsRow } from "./SettingsRow";

const OPTIONS: { value: ThemePreference; label: string; description: string }[] = [
  { value: "light", label: "Light", description: "Always use the light theme" },
  { value: "dark", label: "Dark", description: "Always use the dark theme" },
  { value: "system", label: "Device default", description: "Match your device setting" },
];

const Swatch = ({ mode }: { mode: "light" | "dark" | "split" }) => (
  <span className={classNames("theme-swatch", `theme-swatch--${mode}`)} aria-hidden="true">
    <span className="theme-swatch__half theme-swatch__half--light">
      <span className="theme-swatch__bar" />
      <span className="theme-swatch__panel" />
    </span>
    <span className="theme-swatch__half theme-swatch__half--dark">
      <span className="theme-swatch__bar" />
      <span className="theme-swatch__panel" />
    </span>
  </span>
);

const SettingsAppearanceSection = () => {
  const { preference, setPreference } = useTheme();

  return (
    <div className="settings-section" role="tabpanel" aria-labelledby="settings-tab-appearance">
      <h2 className="settings-section__title">Appearance</h2>
      <SettingsGroup title="Theme">
        <SettingsRow
          label="Color scheme"
          description="Choose how myDrive looks on this device"
          stacked
        >
          <div className="theme-options" role="radiogroup" aria-label="Theme">
            {OPTIONS.map((option) => {
              const selected = preference === option.value;
              return (
                <label
                  key={option.value}
                  className={classNames("theme-option", {
                    "theme-option--selected": selected,
                  })}
                >
                  <input
                    type="radio"
                    name="theme"
                    className="theme-option__input"
                    checked={selected}
                    onChange={() => setPreference(option.value)}
                  />
                  <Swatch
                    mode={option.value === "system" ? "split" : option.value}
                  />
                  <span className="theme-option__label">
                    <span className="theme-option__radio" aria-hidden="true" />
                    {option.label}
                  </span>
                </label>
              );
            })}
          </div>
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
};

export default SettingsAppearanceSection;
