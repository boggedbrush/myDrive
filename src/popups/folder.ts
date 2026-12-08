import Swal from "sweetalert2";

export const renameFolderPopup = async (folderName: string) => {
  const result = await Swal.fire({
    title: "Enter A folder Name",
    input: "text",
    inputValue: folderName,
    showCancelButton: true,
    inputValidator: (value) => {
      if (!value) {
        return "Please Enter a Name";
      }
    },
  });
  return result.value;
};

export const deleteFolderPopup = async () => {
  const result = await Swal.fire({
    title: "Delete folder?",
    text: "You will not be able to recover this folder.",
    icon: "warning",
    showCancelButton: true,
    confirmButtonColor: "#3085d6",
    cancelButtonColor: "#d33",
    confirmButtonText: "Yes",
  });
  return result.value;
};

export const showCreateFolderPopup = async (defaultName = "Untitled folder") => {
  const result = await Swal.fire<string>({
    title: "New folder",
    input: "text",
    inputValue: defaultName,
    inputAttributes: {
      "aria-label": "Folder name",
      autocomplete: "off",
    },
    showCancelButton: true,
    confirmButtonText: "Create",
    cancelButtonText: "Cancel",
    reverseButtons: true,
    buttonsStyling: false,
    customClass: {
      container: "drive-folder-dialog-backdrop",
      popup: "drive-folder-dialog",
      title: "drive-folder-dialog__title",
      input: "drive-folder-dialog__input",
      actions: "drive-folder-dialog__actions",
      confirmButton:
        "drive-folder-dialog__button drive-folder-dialog__button--confirm",
      cancelButton:
        "drive-folder-dialog__button drive-folder-dialog__button--cancel",
      validationMessage: "drive-folder-dialog__validation",
    },
    didOpen: () => {
      Swal.getInput()?.select();
    },
    inputValidator: (value) => {
      if (!value?.trim()) {
        return "Enter a folder name";
      }
    },
    preConfirm: (value) => value.trim(),
  });

  return result.isConfirmed ? result.value : undefined;
};
