import { confirmDialog, promptDialog } from "../components/DialogHost";

export const renameFilePopup = async (filename: string) =>
  promptDialog({
    title: "Rename",
    label: "Name",
    value: filename,
    confirmLabel: "OK",
    selectBaseName: true,
    validate: (value) => (value.trim() ? undefined : "Enter a name"),
  });

// Moving to the trash is reversible (Drive does not ask), and so is restoring.
export const trashItemsPopup = async () => true;
export const restoreItemPopup = async () => true;
export const restoreItemsPopup = async () => true;

export const deleteFilePopup = async () =>
  confirmDialog({
    title: "Delete forever?",
    text: "This file will be deleted forever and you won't be able to restore it.",
    confirmLabel: "Delete forever",
  });

export const deleteItemsPopup = async () =>
  confirmDialog({
    title: "Delete forever?",
    text: "These items will be deleted forever and you won't be able to restore them.",
    confirmLabel: "Delete forever",
  });

export const makePublicPopup = async () =>
  confirmDialog({
    title: "Make file public?",
    text: "Anyone with the link will be able to download the file.",
    confirmLabel: "Make public",
  });

export const makeOneTimePublicPopup = async () =>
  confirmDialog({
    title: "Create one-time link?",
    text: "Anyone with the link will be able to download the file once. Afterwards the link stops working.",
    confirmLabel: "Create link",
  });

export const removeLinkPopup = async () =>
  confirmDialog({
    title: "Remove link?",
    text: "This will remove public access to the file.",
    confirmLabel: "Remove link",
  });
