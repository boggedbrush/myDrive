import QuickAccessItem from "../QuickAccessItem/QuickAccessItem";
import { memo, useState } from "react";
import { useQuickFiles } from "../../hooks/files";
import classNames from "classnames";
import { useUtils } from "../../hooks/utils";
import ChevronOutline from "../../icons/ChevronOutline";

const QuickAccess = memo(() => {
  const { data: quickfilesList } = useQuickFiles(false);
  const [quickAccessExpanded, setQuickAccessExpanded] = useState(false);
  const { isHome } = useUtils();
  const hasQuickFiles = (quickfilesList?.length || 0) > 0;

  return (
    <div
      className="drive-section drive-suggested-files overflow-hidden select-none"
      style={isHome ? { display: "block" } : { display: "none" }}
    >
      <div className="drive-section__heading flex flex-row items-center justify-between">
        {hasQuickFiles ? (
          <button
            type="button"
            className="drive-section__label"
            aria-label={
              quickAccessExpanded
                ? "Collapse suggested files"
                : "Expand suggested files"
            }
            onClick={() => setQuickAccessExpanded(!quickAccessExpanded)}
          >
            <ChevronOutline
              className={classNames("animate-movement", {
                "rotate-180": quickAccessExpanded,
              })}
            />
            <h2>Suggested files</h2>
          </button>
        ) : (
          <h2>Suggested files</h2>
        )}
      </div>

      <div
        className={classNames(
          "drive-card-grid grid animate-movement",
          quickfilesList?.length === 1
            ? "justify-normal"
            : "justify-center xs:justify-normal",
          {
            "max-h-[257px]": !quickAccessExpanded,
            "max-h-[1080px]": quickAccessExpanded,
          }
        )}
      >
        {quickfilesList?.map((file) => (
          <QuickAccessItem key={file._id} file={file} />
        ))}
      </div>
    </div>
  );
});

export default QuickAccess;
