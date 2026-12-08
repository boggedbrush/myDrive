import { confirmDialog, promptDialog } from "../components/DialogHost";

export const renameFolderPopup = async (folderName: string) =>
  promptDialog({
    title: "Rename",
    label: "Name",
    value: folderName,
    confirmLabel: "OK",
    validate: (value) => (value.trim() ? undefined : "Enter a name"),
  });

export const deleteFolderPopup = async () =>
  confirmDialog({
    title: "Delete forever?",
    text: "This folder and everything in it will be deleted forever and you won't be able to restore it.",
    confirmLabel: "Delete forever",
  });

export const emptyTrashPopup = async () =>
  confirmDialog({
    title: "Delete forever?",
    text: "All items in the trash will be deleted forever and you won't be able to restore them.",
    confirmLabel: "Delete forever",
  });

export const showCreateFolderPopup = async (defaultName = "Untitled folder") =>
  promptDialog({
    title: "New folder",
    label: "Folder name",
    value: defaultName,
    confirmLabel: "Create",
    transform: (value) => value.trim(),
    validate: (value) => (value ? undefined : "Enter a folder name"),
  });
