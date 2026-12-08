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
