import { memo } from "react";
import QuickAccessItem from "../QuickAccessItem/QuickAccessItem";
import { useQuickFiles } from "../../hooks/files";
import { useUtils } from "../../hooks/utils";
import { useAppSelector } from "../../hooks/store";
import BrowserSection from "../BrowserSection/BrowserSection";
import BrowserList from "../BrowserList/BrowserList";

/** Home "Suggested files": collapsible section, list or cards per the view preference. */
const QuickAccess = memo(() => {
  const { data: quickfilesList } = useQuickFiles(false);
  const listView = useAppSelector((state) => state.general.listView);
  const { isHome } = useUtils();

  if (!isHome || !quickfilesList?.length) return null;

  return (
    <BrowserSection title="Suggested files" collapsible className="browser-section--suggested-files">
      {listView ? (
        <BrowserList files={quickfilesList} mode="home" quick />
      ) : (
        <div role="listbox" aria-multiselectable="true" aria-label="Suggested files" className="browser-grid browser-grid--files">
          {quickfilesList.map((file) => (
            <QuickAccessItem key={file._id} file={file} layout="grid" />
          ))}
        </div>
      )}
    </BrowserSection>
  );
});

QuickAccess.displayName = "QuickAccess";

export default QuickAccess;
