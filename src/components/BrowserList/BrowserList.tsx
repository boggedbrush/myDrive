/**
 * BrowserList - Drive's list view: one continuous table, folders first, with a
 * sticky sortable column header. Columns drop away as the panel narrows
 * (container queries in _browser.scss); below 1100px rows become Drive's
 * two-line mobile rows.
 */
import React, { memo, useMemo } from "react";
import classNames from "classnames";
import { FileInterface } from "../../types/file";
import { FolderInterface } from "../../types/folders";
import FileItem from "../FileItem/FileItem";
import FolderItem from "../FolderItem/FolderItem";
import { BrowserSortButton, SortArrow, SortField, useBrowserSort } from "../BrowserSort/BrowserSort";
import { recentGroupFor } from "../BrowserContext/browserFormat";
import { useUtils } from "../../hooks/utils";

export type BrowserListMode = "default" | "storage" | "recent" | "home";

interface BrowserListProps {
  folders?: FolderInterface[];
  files: FileInterface[];
  mode?: BrowserListMode;
  /** Files are home "Suggested files". */
  quick?: boolean;
}

const SortHeader = ({
  field,
  label,
  className,
}: {
  field: SortField;
  label: string;
  className: string;
}) => {
  const sort = useBrowserSort();
  const active = sort.field === field;
  return (
    <div
      role="columnheader"
      className={classNames("browser-th", className, { "browser-th--active": active })}
      aria-sort={active ? (sort.ascending ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        className="browser-th__button"
        onClick={() => sort.toggleField(field)}
        title={`Sort by ${label.toLowerCase()}`}
      >
        <span>{label}</span>
        {active && <SortArrow ascending={sort.ascending} />}
      </button>
    </div>
  );
};

const BrowserList = memo(({ folders = [], files, mode = "default", quick }: BrowserListProps) => {
  const { isTrash } = useUtils();
  const sortable = mode === "default";
  const storage = mode === "storage";

  const groups = useMemo(() => {
    if (mode !== "recent") return null;
    const out: { label: string; files: FileInterface[] }[] = [];
    for (const file of files) {
      const label = recentGroupFor(file.uploadDate);
      const last = out[out.length - 1];
      if (last && last.label === label) last.files.push(file);
      else out.push({ label, files: [file] });
    }
    return out;
  }, [files, mode]);

  const fileRows = (list: FileInterface[]) =>
    list.map((file) => (
      <FileItem
        key={file._id}
        file={file}
        layout="list"
        quick={quick}
        storageListMode={storage}
      />
    ));

  return (
    <div
      role="grid"
      aria-multiselectable="true"
      aria-label="Files and folders"
      className={classNames("browser-table", {
        "browser-table--storage": storage,
      })}
    >
      {sortable && (
        <div className="browser-table__mobile-sort">
          <BrowserSortButton />
        </div>
      )}
      <div role="rowgroup" className="browser-table__head">
        <div role="row" className="browser-table__header-row">
          {sortable ? (
            <SortHeader field="name" label="Name" className="browser-th--name" />
          ) : (
            <div role="columnheader" className="browser-th browser-th--name">
              <span className="browser-th__label">
                {storage ? "Files using storage" : "Name"}
              </span>
            </div>
          )}
          {!storage && (
            <div role="columnheader" className="browser-th browser-th--owner">
              <span className="browser-th__label">Owner</span>
            </div>
          )}
          {isTrash ? (
            <div role="columnheader" className="browser-th browser-th--modified">
              <span className="browser-th__label">Date trashed</span>
            </div>
          ) : sortable ? (
            <SortHeader field="modified" label="Last modified" className="browser-th--modified" />
          ) : (
            <div
              role="columnheader"
              className={classNames("browser-th browser-th--modified", {
                "browser-th--active": mode === "recent",
              })}
              aria-sort={mode === "recent" ? "descending" : undefined}
            >
              <span className="browser-th__label">
                Last modified
                {mode === "recent" && <SortArrow ascending={false} />}
              </span>
            </div>
          )}
          <div
            role="columnheader"
            className={classNames("browser-th browser-th--size", {
              "browser-th--active": storage,
            })}
            aria-sort={storage ? "descending" : undefined}
          >
            <span className="browser-th__label">
              {storage ? "Storage used" : "File size"}
              {storage && <SortArrow ascending={false} />}
            </span>
          </div>
          <div role="columnheader" className="browser-th browser-th--more">
            <span className="sr-only">Actions</span>
          </div>
        </div>
      </div>
      <div role="rowgroup" className="browser-table__body">
        {folders.map((folder) => (
          <FolderItem key={folder._id} folder={folder} layout="list" />
        ))}
        {groups
          ? groups.map((group) => (
              <React.Fragment key={group.label}>
                <div role="row" className="browser-table__group">
                  <div role="rowheader">{group.label}</div>
                </div>
                {fileRows(group.files)}
              </React.Fragment>
            ))
          : fileRows(files)}
      </div>
    </div>
  );
});

BrowserList.displayName = "BrowserList";

export default BrowserList;
