import { CSSProperties, useState } from "react";
import { useQuery, UseQueryResult } from "@tanstack/react-query";
import classNames from "classnames";
import { useLocation } from "react-router";
import { getFoldersListAPI } from "../../api/foldersAPI";
import { useAppSelector } from "../../hooks/store";
import { FolderInterface } from "../../types/folders";
import Icon from "../ui/Icon/Icon";

interface FolderNodeProps {
  folder: FolderInterface;
  depth: number;
  goTo: (path: string) => void;
}

/**
 * One folder row of the sidebar "My Drive" tree. Children load lazily on
 * expand, using the same query key shape as useFolders() so the cache is
 * shared and invalidated together with the rest of the app.
 */
const FolderNode = ({ folder, depth, goTo }: FolderNodeProps) => {
  const [expanded, setExpanded] = useState(false);
  const sortBy = useAppSelector((state) => state.filter.sortBy);
  const location = useLocation();
  const { data: children, isFetched }: UseQueryResult<FolderInterface[]> =
    useQuery({
      queryKey: [
        "folders",
        {
          parent: folder._id,
          search: "",
          sortBy,
          limit: undefined,
          trashMode: false,
        },
      ],
      queryFn: getFoldersListAPI,
      enabled: expanded,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    });

  const active = location.pathname === `/folder/${folder._id}`;
  const isLeaf = isFetched && (!children || children.length === 0);

  return (
    <li>
      <div
        className={classNames("drive-nav-item", {
          "drive-nav-item--active": active,
        })}
        style={{ "--depth": depth } as CSSProperties}
      >
        {!isLeaf && (
          <button
            type="button"
            className="drive-nav-item__toggle"
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${folder.name}`}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon name="arrow-right" size={20} />
          </button>
        )}
        <button
          type="button"
          className="drive-nav-item__link"
          title={folder.name}
          aria-current={active ? "page" : undefined}
          onClick={() => goTo(`/folder/${folder._id}`)}
        >
          <Icon
            name="folder"
            filled={active}
            size={20}
            className="drive-nav-item__icon"
          />
          <span className="drive-nav-item__label">{folder.name}</span>
        </button>
      </div>
      {expanded && children && children.length > 0 && (
        <ul className="drive-nav-tree" role="group">
          {children.map((child) => (
            <FolderNode
              key={child._id}
              folder={child}
              depth={depth + 1}
              goTo={goTo}
            />
          ))}
        </ul>
      )}
    </li>
  );
};

const SidebarFolderTree = ({
  folders,
  goTo,
}: {
  folders: FolderInterface[];
  goTo: (path: string) => void;
}) => (
  <ul className="drive-nav-tree" role="group" aria-label="My Drive folders">
    {folders.map((folder) => (
      <FolderNode key={folder._id} folder={folder} depth={1} goTo={goTo} />
    ))}
  </ul>
);

export default SidebarFolderTree;
