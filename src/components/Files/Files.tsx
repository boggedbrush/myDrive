import { memo, useMemo } from "react";
import { useFiles } from "../../hooks/files";
import { useFolders } from "../../hooks/folders";
import FileItem from "../FileItem/FileItem";
import { useAppSelector } from "../../hooks/store";
import { useUtils } from "../../hooks/utils";
import { useBrowser } from "../BrowserContext/BrowserContext";
import BrowserList from "../BrowserList/BrowserList";
import BrowserSection from "../BrowserSection/BrowserSection";
import { BrowserSortButton } from "../BrowserSort/BrowserSort";
import { recentGroupFor } from "../BrowserContext/browserFormat";
import { FileInterface } from "../../types/file";

const FileGrid = ({ files, label }: { files: FileInterface[]; label: string }) => (
  <div
    role="listbox"
    aria-multiselectable="true"
    aria-label={label}
    className="browser-grid browser-grid--files"
  >
    {files.map((file) => (
      <FileItem key={file._id} file={file} layout="grid" />
    ))}
  </div>
);

/**
 * Files of the current route. List view: the whole table (folders first, then
 * files). Grid view: the "Files" card section (Recent: grouped by date).
 */
const Files = memo(() => {
  const { data: fileData } = useFiles(false);
  const { isRecent, isStorage, isHome } = useUtils();
  const { data: folderData } = useFolders(false);
  const listView = useAppSelector((state) => state.general.listView);
  const { typeFilter } = useBrowser();

  const files = useMemo(() => fileData?.pages.flat() ?? [], [fileData]);

  if (isHome) return null;

  const foldersOnRoute = !isRecent && !isStorage;
  const folders =
    foldersOnRoute && typeFilter !== "files" ? folderData ?? [] : [];
  const visibleFiles = typeFilter === "folders" ? [] : files;

  if (listView || isStorage) {
    if (!folders.length && !visibleFiles.length) return null;
    return (
      <BrowserList
        folders={folders}
        files={visibleFiles}
        mode={isStorage ? "storage" : isRecent ? "recent" : "default"}
      />
    );
  }

  if (!visibleFiles.length) return null;

  if (isRecent) {
    const groups: { label: string; files: FileInterface[] }[] = [];
    for (const file of visibleFiles) {
      const label = recentGroupFor(file.uploadDate);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.files.push(file);
      else groups.push({ label, files: [file] });
    }
    return (
      <>
        {groups.map((group) => (
          <BrowserSection key={group.label} title={group.label}>
            <FileGrid files={group.files} label={group.label} />
          </BrowserSection>
        ))}
      </>
    );
  }

  return (
    <BrowserSection
      title="Files"
      actions={folders.length === 0 ? <BrowserSortButton /> : undefined}
    >
      <FileGrid files={visibleFiles} label="Files" />
    </BrowserSection>
  );
});

Files.displayName = "Files";

export default Files;
