import { memo, useEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import {
  makeOneTimePublicAPI,
  makePublicAPI,
  removeLinkAPI,
} from "../../api/filesAPI";
import { useFiles, useQuickFiles } from "../../hooks/files";
import {
  resetShareModal,
  setMainSelect,
  setShareModal,
} from "../../reducers/selected";
import { toast } from "react-toastify";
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
  const { refetch: refetchFiles } = useFiles(false);
  const { refetch: refetchQuickFiles } = useQuickFiles(false);
  const user = useAppSelector((state) => state.user.user);
  const accessMenu = useMenu();
  const doneRef = useRef<HTMLButtonElement>(null);

  const makePublic = async () => {
    try {
      setUpdating(true);
      const { file: updatedFile } = await toast.promise(
        makePublicAPI(file._id),
        {
          pending: "Making Public...",
          success: "Public Link Generated",
          error: "Error Making Public",
        }
      );
      dispatch(
        setMainSelect({
          file: updatedFile,
          id: updatedFile._id,
          type: "file",
          folder: null,
        })
      );
      dispatch(setShareModal(updatedFile));
      refetchFiles();
      refetchQuickFiles();
    } catch (e) {
      console.log("Error making file public", e);
    } finally {
      setUpdating(false);
    }
  };

  const makeOneTimePublic = async () => {
    try {
      setUpdating(true);
      const { file: updatedFile } = await toast.promise(
        makeOneTimePublicAPI(file._id),
        {
          pending: "Making Public...",
          success: "Public Link Generated",
          error: "Error Making Public",
        }
      );
      dispatch(
        setMainSelect({
          file: updatedFile,
          id: updatedFile._id,
          type: "file",
          folder: null,
        })
      );
      dispatch(setShareModal(updatedFile));
      refetchFiles();
      refetchQuickFiles();
    } catch (e) {
      console.log("Error making file public", e);
    } finally {
      setUpdating(false);
    }
  };

  const removeLink = async () => {
    try {
      setUpdating(true);
      const updatedFile = await toast.promise(removeLinkAPI(file._id), {
        pending: "Removing Link...",
        success: "Link Removed",
        error: "Error Removing Link",
      });
      dispatch(
        setMainSelect({
          file: updatedFile,
          id: updatedFile._id,
          type: "file",
          folder: null,
        })
      );
      dispatch(setShareModal(updatedFile));
      refetchFiles();
      refetchQuickFiles();
      setShareLink("");
    } catch (e) {
      console.log("Error removing link", e);
    } finally {
      setUpdating(false);
    }
  };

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
      <OneTimeIcon />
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
          className="dialog-menu"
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
            icon={<OneTimeIcon />}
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

// Material "timer" glyph; the shared Icon set has no one-time/timer icon.
const OneTimeIcon = () => (
  <svg viewBox="0 -960 960 960" width={20} height={20} fill="currentColor" aria-hidden="true">
    <path d="M360-840v-80h240v80H360Zm80 440h80v-240h-80v240Zm40 320q-74 0-139.5-28.5T226-186q-49-49-77.5-114.5T120-440q0-74 28.5-139.5T226-694q49-49 114.5-77.5T480-800q62 0 119 20t107 58l56-56 56 56-56 56q38 50 58 107t20 119q0 74-28.5 139.5T734-186q-49 49-114.5 77.5T480-80Zm0-80q116 0 198-82t82-198q0-116-82-198t-198-82q-116 0-198 82t-82 198q0 116 82 198t198 82Zm0-280Z" />
  </svg>
);

export default SharePopup;
