import { useFolders } from "../../hooks/folders";
import FolderItem from "../FolderItem/FolderItem";
import React, { memo } from "react";
import classNames from "classnames";
import { useUtils } from "../../hooks/utils";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { setSortBy } from "../../reducers/filter";
import ParentBar from "../ParentBar/ParentBar";

const Folders = memo(
  ({ scrollDivRef }: { scrollDivRef: React.RefObject<HTMLDivElement | null> }) => {
    const { data: folders } = useFolders(false);
    const { isTrash, isSearch, isHome, isMyDrive } = useUtils();
    const sortBy = useAppSelector((state) => state.filter.sortBy);
    const dispatch = useAppDispatch();

    const switchOrderSortBy = () => {
      let newSortBy = "";
      switch (sortBy) {
        case "date_asc": {
          newSortBy = "date_desc";
          break;
        }
        case "date_desc": {
          newSortBy = "date_asc";
          break;
        }
        case "alp_asc": {
          newSortBy = "alp_desc";
          break;
        }
        case "alp_desc": {
          newSortBy = "alp_asc";
          break;
        }
        default: {
          newSortBy = "date_desc";
          break;
        }
      }

      dispatch(setSortBy(newSortBy));
    };

    const switchTypeOrderBy = (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value;

      let newSortBy = "date_desc";

      if (value === "date") {
        if (sortBy.includes("asc")) {
          newSortBy = "date_asc";
        } else {
          newSortBy = "date_desc";
        }
      } else if (value === "name") {
        if (sortBy.includes("asc")) {
          newSortBy = "alp_asc";
        } else {
          newSortBy = "alp_desc";
        }
      }

      dispatch(setSortBy(newSortBy));
    };

    const title = (() => {
      if (isTrash) {
        return "Trash";
      } else if (isSearch) {
        return "Search";
      } else if (folders?.length === 0) {
        return "No Folders";
      } else if (isHome) {
        return "Suggested folders";
      } else {
        return "Folders";
      }
    })();

    return (
      <div className="drive-section drive-folders select-none">
        {!isHome && !isMyDrive && (
          <React.Fragment>
            <div className="drive-parent-bar block mb-6">
              <ParentBar />
            </div>
          </React.Fragment>
        )}
        <div className="drive-section__heading flex flex-row justify-between items-center">
          <h2>{title}</h2>
          {!isHome && (
            <div className="drive-sort flex flex-row items-center">
              <button
                type="button"
                className="drive-sort__direction mr-2"
                aria-label="Reverse folder sort order"
                onClick={switchOrderSortBy}
              >
                <svg
                  className="h-3 w-3 cursor-pointer animate"
                  width="6"
                  height="10"
                  viewBox="0 0 6 10"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  style={
                    sortBy === "date_desc" || sortBy === "alp_desc"
                      ? { transform: "scaleY(-1)" }
                      : {}
                  }
                >
                  <g id="upload">
                    <path
                      id="Path"
                      d="M5.58035 2.51616L3.20339 0.139199C3.01776 -0.0463997 2.71681 -0.0463997 2.53119 0.139199L0.154195 2.51616C-0.0282007 2.70502 -0.0229639 3.00597 0.165894 3.18836C0.350128 3.3663 0.642189 3.3663 0.826423 3.18836L2.39191 1.62288V9.50781C2.39191 9.77037 2.60475 9.98321 2.86731 9.98321C3.12988 9.98321 3.34272 9.77037 3.34272 9.50781V1.6229L4.90821 3.18839C5.09706 3.37079 5.39801 3.36555 5.58041 3.17669C5.75829 2.99246 5.75829 2.7004 5.58035 2.51616Z"
                      fill="currentColor"
                    />
                  </g>
                </svg>
              </button>
              <select
                className="text-sm font-medium appearance-none"
                onChange={switchTypeOrderBy}
                value={
                  sortBy === "alp_desc" || sortBy === "alp_asc"
                    ? "name"
                    : "date"
                }
              >
                <option value="date">Modified</option>
                <option value="name">Name</option>
              </select>
            </div>
          )}
        </div>

        <div
          className={classNames(
            "drive-folder-grid grid",
            folders?.length === 1
              ? "justify-normal"
              : "justify-center xs:justify-normal"
          )}
        >
          {folders?.map((folder) => (
            <FolderItem
              folder={folder}
              key={folder._id}
              scrollDivRef={scrollDivRef}
            />
          ))}
        </div>
      </div>
    );
  }
);

export default Folders;
