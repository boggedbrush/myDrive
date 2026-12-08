import { ReactNode, useState } from "react";
import classNames from "classnames";
import { Icon, IconButton, LinearProgress, Logo, TextField } from "../ui";
import type { IconName, TextFieldProps } from "../ui";

/**
 * Shared layout of the public account pages (sign in, create account, reset
 * password, verify email): a tinted page with a centred rounded card. Two
 * columns on desktop (logo, headline and supporting line on the left, content
 * on the right), a single full-bleed column on mobile. A linear progress bar
 * runs along the top edge of the card while a request is in flight.
 */
interface AuthCardProps {
  title: string;
  subtitle?: ReactNode;
  loading?: boolean;
  children: ReactNode;
  className?: string;
}

export const AuthCard = ({
  title,
  subtitle,
  loading = false,
  children,
  className,
}: AuthCardProps) => (
  <div className="auth-page">
    <main className={classNames("auth-card", className)}>
      {loading && (
        <LinearProgress className="auth-card__progress" aria-label="Working" />
      )}
      <div className="auth-card__intro">
        <Logo size={40} className="auth-card__logo" />
        <h1 className="auth-card__title">{title}</h1>
        {subtitle && <p className="auth-card__subtitle">{subtitle}</p>}
      </div>
      <div className="auth-card__content">{children}</div>
    </main>
    <footer className="auth-footer">
      <span>myDrive</span>
      <span aria-hidden="true">·</span>
      <span>Your files, on your own server</span>
    </footer>
  </div>
);

/** Icon + headline + supporting text + actions, for success / pending / error states. */
export const AuthStatus = ({
  icon,
  tone,
  pending = false,
  title,
  text,
  children,
}: {
  icon?: IconName;
  tone: "success" | "error" | "pending";
  pending?: boolean;
  title: string;
  text?: ReactNode;
  children?: ReactNode;
}) => (
  <div className="auth-status" role="status" aria-live="polite">
    <span className={classNames("auth-status__badge", `auth-status__badge--${tone}`)}>
      {pending || !icon ? (
        <span className="auth-status__spinner" aria-hidden="true" />
      ) : (
        <Icon name={icon} size={32} filled />
      )}
    </span>
    <h2 className="auth-status__title">{title}</h2>
    {text && <p className="auth-status__text">{text}</p>}
    {children && <div className="auth-status__actions">{children}</div>}
  </div>
);

const VisibilityOff = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 -960 960 960"
    width={24}
    height={24}
    fill="currentColor"
    aria-hidden="true"
    className="ui-icon"
  >
    <path d="m644-428-58-58q9-47-27-88t-93-32l-58-58q17-8 34.5-12t37.500-4q75 0 127.500 52.500T660-500q0 20-4 37.500T644-428Zm128 126-58-56q38-29 67.500-63.500T832-500q-50-101-143.500-160.500T480-720q-29 0-57 4t-55 12l-62-62q41-17 84-25.500t90-8.500q151 0 269 83.500T920-500q-23 59-60.500 109.500T772-302Zm20 246L624-222q-35 11-70.500 16.500T480-200q-151 0-269-83.500T40-500q21-53 53-98.500t73-81.500L56-792l56-56 736 736-56 56ZM222-624q-29 26-53 57t-41 67q50 101 143.500 160.500T480-280q20 0 39-2.500t39-5.500l-36-38q-11 3-21 4.500t-21 1.500q-75 0-127.500-52.500T300-500q0-11 1.500-21t4.500-21l-84-82Zm319 93Zm-151 75Z" />
  </svg>
);

/** Outlined TextField for passwords with a show / hide toggle. */
export const PasswordField = (props: Omit<TextFieldProps, "type" | "trailing">) => {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? "text" : "password"}
      trailing={
        <IconButton
          label={visible ? "Hide password" : "Show password"}
          size="sm"
          tooltip={false}
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
        >
          {visible ? <VisibilityOff /> : <Icon name="visibility" />}
        </IconButton>
      }
    />
  );
};
