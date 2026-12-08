/**
 * Avatar - circular user avatar: image when `src` is given, else the first
 * letter of name/email on a colour derived from that string.
 *
 *   <Avatar email={user.email} />            // 32px
 *   <Avatar name="Ada Lovelace" size={80} />
 */
import classNames from "classnames";

export interface AvatarProps {
  name?: string | null;
  email?: string | null;
  src?: string | null;
  size?: number;
  className?: string;
  /** Accessible label; decorative (aria-hidden) when omitted. */
  alt?: string;
}

const COLORS = [
  "#5b4ee8",
  "#0b7a75",
  "#b0306a",
  "#c2410c",
  "#1e6fb8",
  "#6b7a10",
  "#7c3aed",
  "#0f766e",
];

const hash = (value: string) => {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
};

const Avatar = ({ name, email, src, size = 32, className, alt }: AvatarProps) => {
  const source = (name || email || "?").trim();
  const initial = source.charAt(0).toUpperCase() || "?";
  const style = {
    width: size,
    height: size,
    fontSize: Math.round(size * 0.45),
    background: src ? undefined : COLORS[hash(source) % COLORS.length],
  };
  return (
    <span
      className={classNames("ui-avatar", className)}
      style={style}
      role={alt ? "img" : undefined}
      aria-label={alt}
      aria-hidden={alt ? undefined : true}
    >
      {src ? <img src={src} alt="" /> : initial}
    </span>
  );
};

export default Avatar;
