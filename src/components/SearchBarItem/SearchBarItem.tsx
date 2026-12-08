import { FileInterface } from "../../types/file";
import { FolderInterface } from "../../types/folders";
import FileTypeIcon, {
  FILE_KIND_LABELS,
  getFileKind,
} from "../ui/Icon/FileTypeIcon";

interface SearchBarItemProps {
  file?: FileInterface;
  folder?: FolderInterface;
  type: "file" | "folder";
  fileClick: (file: FileInterface) => void;
  folderClick: (folder: FolderInterface) => void;
  /** Option id for aria-activedescendant. */
  id?: string;
  /** Highlighted by keyboard navigation. */
  active?: boolean;
  onHover?: () => void;
}

const SearchBarItem = (props: SearchBarItemProps) => {
  const { type, folder, file, fileClick, folderClick, id, active, onHover } =
    props;

  if (type === "folder" && folder) {
    return (
      <button
        type="button"
        role="option"
        id={id}
        aria-selected={!!active}
        tabIndex={-1}
        className="drive-search-item"
        onClick={() => folderClick(folder)}
        onMouseEnter={onHover}
      >
        <FileTypeIcon kind="folder" size={24} />
        <span className="drive-search-item__text">
          <span className="drive-search-item__name">{folder.name}</span>
          <span className="drive-search-item__meta">Folder</span>
        </span>
      </button>
    );
  } else if (type === "file" && file) {
    const kind = getFileKind(file.filename);
    return (
      <button
        type="button"
        role="option"
        id={id}
        aria-selected={!!active}
        tabIndex={-1}
        className="drive-search-item"
        onClick={() => fileClick(file)}
        onMouseEnter={onHover}
      >
        <FileTypeIcon kind={kind} size={24} />
        <span className="drive-search-item__text">
          <span className="drive-search-item__name">{file.filename}</span>
          <span className="drive-search-item__meta">
            {FILE_KIND_LABELS[kind]}
          </span>
        </span>
      </button>
    );
  }
  return null;
};

export default SearchBarItem;
