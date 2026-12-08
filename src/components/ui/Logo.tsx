/**
 * Logo - the myDrive mark (original design: two-tone folder with a lowercase
 * "m") and the header lockup (mark + "myDrive" wordmark).
 *
 *   <Logo />                    // lockup, 40px mark
 *   <Logo variant="mark" size={24} />
 *
 * Static files of the mark: public/images/logo-mark.svg (favicon/PWA icons
 * are generated from it by scripts/generate-brand-icons.mjs).
 */
import classNames from "classnames";

export interface LogoProps {
  variant?: "lockup" | "mark";
  size?: number;
  className?: string;
}

export const LogoMark = ({ size = 40, className }: { size?: number; className?: string }) => (
  <svg
    className={classNames("ui-logo__mark", className)}
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 48 48"
    width={size}
    height={size}
    aria-hidden="true"
    focusable="false"
  >
    <path
      fill="#5b4ee8"
      d="M8 8h10.3a4 4 0 0 1 2.9 1.2L24 12h16a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4z"
    />
    <path
      fill="#18b7c9"
      d="M7 17h34a3 3 0 0 1 3 3v16a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V20a3 3 0 0 1 3-3z"
    />
    <path
      fill="none"
      stroke="#fff"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M16.5 34v-5.5a3.75 3.75 0 0 1 7.5 0V34m0-5.5a3.75 3.75 0 0 1 7.5 0V34"
    />
  </svg>
);

const Logo = ({ variant = "lockup", size = 40, className }: LogoProps) => {
  if (variant === "mark") return <LogoMark size={size} className={className} />;
  return (
    <span className={classNames("ui-logo", className)}>
      <LogoMark size={size} />
      <span className="ui-logo__wordmark">myDrive</span>
    </span>
  );
};

export default Logo;
