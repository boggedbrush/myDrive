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
          <Icon name={visible ? "visibility-off" : "visibility"} />
        </IconButton>
      }
    />
  );
};
