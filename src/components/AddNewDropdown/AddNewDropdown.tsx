import { useParams } from "react-router";
import { createFolderAPI } from "../../api/foldersAPI";
import { showCreateFolderPopup } from "../../popups/folder";
import React, { RefObject, useEffect, useRef, useState } from "react";
import { useUploader } from "../../hooks/files";
import { useInvalidateDrive } from "../../hooks/itemMutations";
import { showSnackbar } from "../ui";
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
  const invalidate = useInvalidateDrive();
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

    try {
      await createFolderAPI(folderName, params.id);
    } catch (e) {
      console.log("Error creating folder", e);
      showSnackbar("Couldn\u2019t create the folder. Try again.");
    }
    invalidate();
  };

  const handleUpload = (e: React.FormEvent<HTMLInputElement>) => {
    e.preventDefault();
    closeDropdown();

    const files = uploadRef.current?.files;
    if (!files || !files.length) return;

    const list = Array.from(files);
    // Clear the input so picking the same file again still fires onChange.
    e.currentTarget.value = "";
    uploadFiles(list);
  };

  const checkForWebkitDirectory = (items: FileList | File[]) => {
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

    const input = e.currentTarget;
    if (!items || !items.length) {
      showSnackbar("That folder is empty, so there is nothing to upload");
      input.value = "";
      return;
    }

    const hasWebkitDirectory = checkForWebkitDirectory(items);

    const list = Array.from(items);
    // Clear the input so picking the same folder again still fires onChange.
    input.value = "";
    if (!hasWebkitDirectory) {
      uploadFiles(list);
    } else {
      uploadFolder(list);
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
        sheet="touch"
        sheetTitle="Create new"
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
