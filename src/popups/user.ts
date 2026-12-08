import { confirmDialog } from "../components/DialogHost";

export const emailVerificationSentPopup = async () => {
  await confirmDialog({
    title: "Email verification sent",
    text: "Check your inbox for the verification link.",
    confirmLabel: "OK",
    hideCancel: true,
  });
  return true;
};
