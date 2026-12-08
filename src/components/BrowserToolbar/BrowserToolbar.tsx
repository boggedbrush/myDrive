/**
 * BrowserToolbar - the row under the page header. With nothing selected it
 * shows Drive's filter chips (only filters that are honest here: a Type chip
 * that shows only folders or only files - both lists are complete, so no
 * client-side filtering of a partially loaded page). With a selection the
 * selection toolbar (MultiSelectBar, owned by the menus area) takes the row.
 */
import { memo } from "react";
import classNames from "classnames";
import { useAppSelector } from "../../hooks/store";
import { useUtils } from "../../hooks/utils";
import { useFolders } from "../../hooks/folders";
import { useFiles } from "../../hooks/files";
import MultiSelectBar from "../MultiSelectBar/MultiSelectBar";
import { Chip, FileTypeIcon, Icon, Menu, MenuItem, useMenu } from "../ui";
import { BrowserTypeFilter, useBrowser } from "../BrowserContext/BrowserContext";

const TYPE_LABELS: Record<Exclude<BrowserTypeFilter, "all">, string> = {
  folders: "Folders",
  files: "Files",
};

const TypeChip = () => {
  const { typeFilter, setTypeFilter } = useBrowser();
  const menu = useMenu();
  const active = typeFilter !== "all";

  return (
    <>
      <Chip
        ref={menu.anchorRef}
        label={active ? TYPE_LABELS[typeFilter] : "Type"}
        icon={
          active ? (
            typeFilter === "folders" ? (
              <FileTypeIcon kind="folder" size={18} />
            ) : (
              <Icon name="file" size={18} />
            )
          ) : undefined
        }
        dropdown
        selected={active}
        onClear={() => setTypeFilter("all")}
        clearLabel="Clear type filter"
        aria-expanded={menu.open}
        onClick={menu.toggle}
      />
      <Menu {...menu.props} aria-label="Type" minWidth={200}>
        <MenuItem
          icon={<FileTypeIcon kind="folder" size={20} />}
          onSelect={() => setTypeFilter("folders")}
        >
          Folders
        </MenuItem>
        <MenuItem icon="file" onSelect={() => setTypeFilter("files")}>
          Files
        </MenuItem>
      </Menu>
    </>
  );
};

const BrowserToolbar = memo(() => {
  const hasSelection = useAppSelector((state) => state.selected.multiSelectMode);
  const { isHome, isRecent, isStorage } = useUtils();
  const { data: folders } = useFolders(false);
  const { data: files } = useFiles(false);
  const { typeFilter } = useBrowser();
  const hasItems =
    !!folders?.length || !!files?.pages.some((page) => page.length > 0);
  const showTypeChip =
    !isHome && !isRecent && !isStorage && (hasItems || typeFilter !== "all");

  return (
    <div
      className={classNames("browser-toolbar", {
        "browser-toolbar--selecting": hasSelection,
        "browser-toolbar--empty": !hasSelection && !showTypeChip,
      })}
    >
      <div className="browser-toolbar__selection">
        <MultiSelectBar />
      </div>
      {!hasSelection && (
        <div className="browser-toolbar__chips" role="toolbar" aria-label="Filters">
          {showTypeChip && <TypeChip />}
        </div>
      )}
    </div>
  );
});

BrowserToolbar.displayName = "BrowserToolbar";

export default BrowserToolbar;
