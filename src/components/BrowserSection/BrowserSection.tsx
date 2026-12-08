/**
 * BrowserSection - Drive's section heading ("Folders", "Files", "Suggested
 * files"), optionally collapsible with the leading caret.
 */
import { ReactNode, useId, useState } from "react";
import classNames from "classnames";
import { Icon } from "../ui";

interface BrowserSectionProps {
  title: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** Right side of the heading row (sort button etc.). */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

const BrowserSection = ({
  title,
  collapsible = false,
  defaultOpen = true,
  actions,
  className,
  children,
}: BrowserSectionProps) => {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const expanded = !collapsible || open;

  return (
    <section className={classNames("browser-section", className)} aria-labelledby={id}>
      <div className="browser-section__header">
        {collapsible ? (
          <button
            type="button"
            className="browser-section__toggle"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Icon
              name="arrow-drop-down"
              size={24}
              className={classNames("browser-section__caret", {
                "browser-section__caret--closed": !open,
              })}
            />
            <h2 id={id}>{title}</h2>
          </button>
        ) : (
          <h2 id={id}>{title}</h2>
        )}
        {actions && <div className="browser-section__actions">{actions}</div>}
      </div>
      {expanded && <div className="browser-section__body">{children}</div>}
    </section>
  );
};

export default BrowserSection;
