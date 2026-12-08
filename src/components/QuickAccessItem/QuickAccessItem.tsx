import { memo } from "react";
import { FileInterface } from "../../types/file";
import FileItem from "../FileItem/FileItem";
import { ItemLayout } from "../BrowserContext/BrowserItemParts";

interface QuickAccessItemProps {
  file: FileInterface;
  /** Defaults to the list/grid preference. */
  layout?: ItemLayout;
}

/** Home "Suggested files" item: a FileItem whose selection type is "quick-item". */
const QuickAccessItem = memo(({ file, layout }: QuickAccessItemProps) => (
  <FileItem file={file} quick layout={layout} />
));

QuickAccessItem.displayName = "QuickAccessItem";

export default QuickAccessItem;
