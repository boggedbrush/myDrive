import { connect } from "react-redux";
import React from "react";
import classNames from "classnames";
import { getCancelToken } from "../../utils/cancelTokenManager";
import { UploadItemType } from "../../reducers/uploader";
import { CircularProgress, FileTypeIcon, Icon, IconButton } from "../ui";

const UploadItem: React.FC<UploadItemType> = (props) => {
  const { completed, canceled, progress, name, id, type } = props;

  const cancelUpload = () => {
    getCancelToken(id)?.cancel();
  };

  const inProgress = !completed && !canceled;
  const status = completed
    ? "Upload complete"
    : canceled
    ? "Upload failed or cancelled"
    : "Uploading";

  return (
    <li
      className={classNames("upload-item", {
        "upload-item--active": inProgress,
      })}
    >
      {type === "folder" ? (
        <FileTypeIcon kind="folder" size={24} />
      ) : (
        <FileTypeIcon filename={name} size={24} />
      )}
      <span className="upload-item__name" title={name}>
        {name}
      </span>
      <span className="upload-item__status" title={status}>
        {completed && (
          <Icon
            name="check-circle"
            filled
            size={24}
            className="upload-item__done"
            title={status}
          />
        )}
        {canceled && !completed && (
          <Icon
            name="error"
            filled
            size={24}
            className="upload-item__failed"
            title={status}
          />
        )}
        {inProgress && (
          <>
            <span className="upload-item__progress">
              <CircularProgress
                size={24}
                strokeWidth={3}
                value={type === "file" ? progress : undefined}
                aria-label="Uploading"
              />
            </span>
            <IconButton
              icon="close"
              label="Cancel upload"
              size="sm"
              iconSize={20}
              className="upload-item__cancel"
              onClick={cancelUpload}
            />
          </>
        )}
      </span>
    </li>
  );
};

export default connect()(UploadItem);
