import React, { memo } from "react";
import { useFolders } from "../../hooks/folders";
import FolderItem from "../FolderItem/FolderItem";
import { useUtils } from "../../hooks/utils";
import { useAppSelector } from "../../hooks/store";
import BrowserSection from "../BrowserSection/BrowserSection";
import { BrowserSortButton } from "../BrowserSort/BrowserSort";
import { useBrowser } from "../BrowserContext/BrowserContext";

const SUGGESTED_FOLDER_LIMIT = 8;

/**
 * Grid-view "Folders" section (compact folder chips), or Home's collapsible
 * "Suggested folders". In list view folders are rows of the Files table.
 */
const Folders = memo(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  (_props: { scrollDivRef?: React.RefObject<HTMLDivElement | null> }) => {
    const { data: folders } = useFolders(false);
    const listView = useAppSelector((state) => state.general.listView);
    const { isHome, isRecent, isStorage } = useUtils();
    const { typeFilter } = useBrowser();

    if (isRecent || isStorage || !folders?.length) return null;

    if (isHome) {
      return (
        <BrowserSection title="Suggested folders" collapsible>
          <div
            role="listbox"
            aria-multiselectable="true"
            aria-label="Suggested folders"
            className="browser-grid browser-grid--folders browser-grid--suggested"
          >
            {folders.slice(0, SUGGESTED_FOLDER_LIMIT).map((folder) => (
              <FolderItem key={folder._id} folder={folder} layout="grid" suggested />
            ))}
          </div>
        </BrowserSection>
      );
    }

    if (listView || typeFilter === "files") return null;

    return (
      <BrowserSection title="Folders" actions={<BrowserSortButton />}>
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label="Folders"
          className="browser-grid browser-grid--folders"
        >
          {folders.map((folder) => (
            <FolderItem key={folder._id} folder={folder} layout="grid" />
          ))}
        </div>
      </BrowserSection>
    );
  }
);

Folders.displayName = "Folders";

export default Folders;
