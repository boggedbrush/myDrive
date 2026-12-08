import { memo, useEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import {
  makeOneTimePublicAPI,
  makePublicAPI,
  removeLinkAPI,
} from "../../api/filesAPI";
import { useInvalidateDrive } from "../../hooks/itemMutations";
import { FileInterface } from "../../types/file";
import {
  resetShareModal,
  setShareModal,
  updateSelectedItem,
} from "../../reducers/selected";
import {
  Avatar,
  Button,
  Dialog,
  Icon,
  Menu,
  MenuItem,
  Tooltip,
  showSnackbar,
  useMenu,
} from "../ui";

const SharePopup = memo(() => {
  const file = useAppSelector((state) => state.selected.shareModal.file)!;
  const [updating, setUpdating] = useState(false);
  const [shareLink, setShareLink] = useState("");
  const [shareType, setShareType] = useState<"private" | "public" | "one">(
    "private"
  );
  const dispatch = useAppDispatch();
  const invalidate = useInvalidateDrive();
  const user = useAppSelector((state) => state.user.user);
  const accessMenu = useMenu();
  const doneRef = useRef<HTMLButtonElement>(null);

  const applyAccess = async (
    request: () => Promise<FileInterface>,
    message: string
  ) => {
    try {
      setUpdating(true);
      const updatedFile = await request();
      if (!updatedFile?.metadata) throw new Error("Unexpected response");
      dispatch(updateSelectedItem({ file: updatedFile }));
      dispatch(setShareModal(updatedFile));
      if (!updatedFile.metadata.link) setShareLink("");
      invalidate();
      showSnackbar(message);
    } catch (e) {
      console.log("Error changing link access", e);
      showSnackbar("Couldn’t change link access. Try again.");
      // Show the access the file really has.
      setShareType(
        file.metadata.link ? file.metadata.linkType || "public" : "private"
      );
    } finally {
      setUpdating(false);
    }
  };

  const makePublic = () =>
    applyAccess(
      async () => (await makePublicAPI(file._id)).file,
      "Anyone with the link can now download this file"
    );

  const makeOneTimePublic = () =>
    applyAccess(
      async () => (await makeOneTimePublicAPI(file._id)).file,
      "One-time link created"
    );

  const removeLink = () =>
    applyAccess(() => removeLinkAPI(file._id), "Link sharing turned off");

  const copyLink = () => {
    if (shareType === "private" || !shareLink) return;
    navigator.clipboard.writeText(shareLink);
    showSnackbar("Link copied");
  };

  const closeShareModal = () => {
    dispatch(resetShareModal());
  };

  useEffect(() => {
    if (!file.metadata.link) return;
    const url = `${window.location.origin}/public-download/${file._id}/${file.metadata.link}`;
    setShareLink(url);
    setShareType(file.metadata.linkType ? file.metadata.linkType : "private");
  }, [file._id, file.metadata.link, file.metadata.linkType]);

  const changeAccess = async (value: "private" | "public" | "one") => {
    if (value === shareType || updating) return;
    setShareType(value);
    if (value === "private") await removeLink();
    else if (value === "one") await makeOneTimePublic();
    else await makePublic();
  };

  const access = {
    private: {
      label: "Restricted",
      description: "Only you can open and download this file.",
    },
    public: {
      label: "Anyone with the link",
      description: "Anyone on the internet with the link can view and download.",
    },
    one: {
      label: "One-time link",
      description:
        "Anyone with the link can download once. After that the link stops working and the file is restricted again.",
    },
  }[shareType];

  const accessIcon = (type: "private" | "public" | "one") =>
    type === "private" ? (
      <Icon name="lock" size={20} />
    ) : type === "public" ? (
      <Icon name="public" size={20} />
    ) : (
      <Icon name="timer" size={20} />
    );

  const copyButton = (
    <Button
      variant="outlined"
      icon="link"
      onClick={copyLink}
      disabled={shareType === "private" || updating}
    >
      Copy link
    </Button>
  );

  return (
    <Dialog
      open
      size="md"
      className="share-dialog"
      initialFocusRef={doneRef}
      onClose={closeShareModal}
      title={`Share \u201c${file.filename}\u201d`}
      actions={
        <>
          <span className="share-dialog__copy">
            {shareType === "private" ? (
              <Tooltip label="Turn on link sharing under General access to copy a link">
                <span>{copyButton}</span>
              </Tooltip>
            ) : (
              copyButton
            )}
          </span>
          <Button variant="filled" ref={doneRef} onClick={closeShareModal}>
            Done
          </Button>
        </>
      }
    >
      <section className="share-dialog__section">
        <h3 className="share-dialog__heading">People with access</h3>
        <div className="share-dialog__row">
          <Avatar email={user?.email} name={user?.name} size={40} />
          <div className="share-dialog__row-text">
            <div className="share-dialog__row-title">
              {user?.name || user?.email}
            </div>
            {user?.name && (
              <div className="share-dialog__row-sub">{user.email}</div>
            )}
          </div>
          <span className="share-dialog__role">Owner</span>
        </div>
      </section>
      <section className="share-dialog__section">
        <h3 className="share-dialog__heading">General access</h3>
        <div className="share-dialog__row share-dialog__row--top">
          <span
            className={`share-dialog__access-icon share-dialog__access-icon--${shareType}`}
          >
            {accessIcon(shareType)}
          </span>
          <div className="share-dialog__row-text">
            <button
              type="button"
              ref={accessMenu.anchorRef}
              className="share-dialog__select"
              onClick={accessMenu.toggle}
              aria-haspopup="menu"
              aria-expanded={accessMenu.open}
              disabled={updating}
            >
              <span>{access.label}</span>
              {updating ? (
                <span className="share-dialog__spinner" aria-label="Updating" />
              ) : (
                <Icon name="arrow-drop-down" size={24} />
              )}
            </button>
            <div className="share-dialog__row-sub">{access.description}</div>
          </div>
        </div>
        <Menu
          {...accessMenu.props}
          aria-label="General access"
          minWidth={240}
        >
          <MenuItem
            icon="lock"
            checked={shareType === "private"}
            onSelect={() => changeAccess("private")}
          >
            Restricted
          </MenuItem>
          <MenuItem
            icon="public"
            checked={shareType === "public"}
            onSelect={() => changeAccess("public")}
          >
            Anyone with the link
          </MenuItem>
          <MenuItem
            icon="timer"
            checked={shareType === "one"}
            onSelect={() => changeAccess("one")}
          >
            One-time link
          </MenuItem>
        </Menu>
      </section>
    </Dialog>
  );
});

export default SharePopup;
