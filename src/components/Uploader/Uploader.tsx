import { memo, useMemo, useState } from "react";
import classNames from "classnames";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { resetUploads } from "../../reducers/uploader";
import {
  cancelAllFileUploads,
} from "../../utils/cancelTokenManager";
import UploadItem from "../UploadItem/UploadItem";
import { IconButton } from "../ui";

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const Uploader = memo(() => {
  const [minimized, setMinimized] = useState(false);
  const uploads = useAppSelector((state) => state.uploader.uploads);
  const dispatch = useAppDispatch();

  const { title, activeCount, subtitle } = useMemo(() => {
    const active = uploads.filter((u) => !u.completed && !u.canceled);
    const completed = uploads.filter((u) => u.completed);
    const failed = uploads.filter((u) => u.canceled && !u.completed);

    let heading: string;
    if (active.length) {
      heading = `Uploading ${plural(active.length, "item", "items")}`;
    } else if (completed.length) {
      heading = `${plural(completed.length, "upload", "uploads")} complete`;
    } else {
      heading = "Upload cancelled";
    }

    let sub = "";
    if (active.length) {
      const fileUploads = active.filter((u) => u.type === "file");
      if (fileUploads.length) {
        const average = Math.round(
          fileUploads.reduce((sum, u) => sum + (u.progress || 0), 0) /
            fileUploads.length
        );
        sub = `${average}% uploaded`;
      } else {
        sub = "Uploading…";
      }
    } else if (failed.length && completed.length) {
      sub = `${plural(failed.length, "upload", "uploads")} failed or cancelled`;
    }
    return { title: heading, activeCount: active.length, subtitle: sub };
  }, [uploads]);

  const closeUploader = () => {
    cancelAllFileUploads();
    dispatch(resetUploads());
  };

  return (
    <section
      className={classNames("uploader", { "uploader--minimized": minimized })}
      aria-label="Uploads"
    >
      <header className="uploader__header">
        <h2 className="uploader__title" aria-live="polite">
          {title}
        </h2>
        <div className="uploader__header-actions">
          <IconButton
            icon={minimized ? "expand-less" : "expand-more"}
            label={minimized ? "Expand" : "Minimize"}
            size="sm"
            onClick={() => setMinimized((value) => !value)}
          />
          <IconButton
            icon="close"
            label="Close"
            size="sm"
            onClick={closeUploader}
          />
        </div>
      </header>
      {!minimized && subtitle && (
        <div className="uploader__sub">
          <span>{subtitle}</span>
          {activeCount > 0 && (
            <button
              type="button"
              className="uploader__cancel"
              onClick={() => cancelAllFileUploads()}
            >
              Cancel
            </button>
          )}
        </div>
      )}
      {!minimized && (
        <ul className="uploader__list">
          {uploads.map((upload) => (
            <UploadItem key={upload.id} {...upload} />
          ))}
        </ul>
      )}
    </section>
  );
});

export default Uploader;
