import { useParams } from "react-router-dom";
import { createFolderAPI } from "../../api/foldersAPI";
import { showCreateFolderPopup } from "../../popups/folder";
import React, { RefObject, useEffect, useRef, useState } from "react";
import { useUploader } from "../../hooks/files";
import Swal from "sweetalert2";
import { useFolders } from "../../hooks/folders";
import { Menu, MenuDivider, MenuItem } from "../ui/Menu";
import { Placement } from "../ui/utils/position";

interface AddNewDropdownProps {
  /** Menu open state (controlled by the New button / FAB). */
  isDropdownOpen: boolean;
  closeDropdown: () => void;
  /** Element the menu attaches to. */
  anchorEl: HTMLElement | null;
  placement?: Placement;
  /** Gap from the anchor; negative overlaps it (Drive's New menu covers the button). */
  offset?: number;
  initialFocus?: "menu" | "first";
}

/**
 * The "New" menu: New folder / File upload / Folder upload. The hidden file
 * inputs stay mounted while the menu is closed, because the browser's file
 * picker reports its result after the menu has gone.
 */
const AddNewDropdown: React.FC<AddNewDropdownProps> = ({
  closeDropdown,
  isDropdownOpen,
  anchorEl,
  placement = "bottom-start",
  offset,
  initialFocus = "menu",
}) => {
  const params = useParams();
  const { refetch: refetchFolders } = useFolders(false);
  const [supportsWebkitDirectory, setSupportsWebkitDirectory] = useState(false);
  const uploadRef: RefObject<HTMLInputElement | null> = useRef(null);
  const uploadFolderRef: RefObject<HTMLInputElement | null> = useRef(null);
  const { uploadFiles, uploadFolder } = useUploader();

  const createFolder = async () => {
    closeDropdown();
    const folderName = await showCreateFolderPopup();

    if (folderName === undefined || folderName === null) {
      return;
    }

    await createFolderAPI(folderName, params.id);
    refetchFolders();
  };

  const handleUpload = (e: React.FormEvent<HTMLInputElement>) => {
    e.preventDefault();
    closeDropdown();

    const files = uploadRef.current?.files;
    if (!files) return;

    uploadFiles(files);
  };

  const checkForWebkitDirectory = (items: FileList) => {
    for (let i = 0; i < items.length; i++) {
      if (!items[i].webkitRelativePath) {
        return false;
      }
    }
    return true;
  };

  const handleFolderUpload = (e: React.FormEvent<HTMLInputElement>) => {
    e.preventDefault();
    closeDropdown();

    const items = uploadFolderRef.current?.files;

    if (!items || !items.length) {
      Swal.fire({
        title: "No items selected",
        icon: "error",
        confirmButtonColor: "#3085d6",
        confirmButtonText: "Okay",
      });
      return;
    }

    const hasWebkitDirectory = checkForWebkitDirectory(items);

    if (!hasWebkitDirectory) {
      uploadFiles(items);
    } else {
      uploadFolder(items);
    }
  };

  const triggerFileUpload = () => {
    if (uploadRef.current) {
      uploadRef.current.click();
    }
  };

  const triggerFolderUpload = () => {
    if (uploadFolderRef.current) {
      uploadFolderRef.current.click();
    }
  };

  useEffect(() => {
    if (uploadFolderRef.current) {
      setSupportsWebkitDirectory("webkitdirectory" in uploadFolderRef.current);
    }
  }, []);

  return (
    <>
      <input
        className="hidden"
        ref={uploadRef}
        type="file"
        multiple={true}
        onChange={handleUpload}
        tabIndex={-1}
        aria-hidden="true"
      />
      <input
        className="hidden"
        ref={uploadFolderRef}
        type="file"
        webkitdirectory="true"
        onChange={handleFolderUpload}
        tabIndex={-1}
        aria-hidden="true"
      />
      <Menu
        open={isDropdownOpen}
        onClose={closeDropdown}
        anchorEl={anchorEl}
        placement={placement}
        offset={offset}
        initialFocus={initialFocus}
        minWidth={280}
        aria-label="New"
        id="add-new-dropdown"
      >
        <MenuItem icon="new-folder" onSelect={createFolder}>
          New folder
        </MenuItem>
        <MenuDivider />
        <MenuItem icon="upload-file" onSelect={triggerFileUpload}>
          File upload
        </MenuItem>
        {supportsWebkitDirectory && (
          <MenuItem icon="upload-folder" onSelect={triggerFolderUpload}>
            Folder upload
          </MenuItem>
        )}
      </Menu>
    </>
  );
};

export default AddNewDropdown;
