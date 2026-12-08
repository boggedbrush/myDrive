import { useState } from "react";
import dayjs from "dayjs";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { downloadFileAPI } from "../../api/filesAPI";
import { resetPopupSelect } from "../../reducers/selected";
import formatStorageSize from "../../utils/formatStorageSize";
import { Button, FileTypeIcon } from "../ui";
import PreviewOverlay from "../PreviewOverlay/PreviewOverlay";

/**
 * "No preview available" overlay for files the app cannot preview. Same
 * frame (top bar, actions, details) as the media viewer.
 */
const FileInfoPopup = () => {
  const file = useAppSelector((state) => state.selected.popupModal.file)!;
  const type = useAppSelector((state) => state.selected.popupModal.type);
  const dispatch = useAppDispatch();
  const [detailsOpen, setDetailsOpen] = useState(false);

  const close = () => dispatch(resetPopupSelect());
  const download = () => downloadFileAPI(file._id);

  return (
    <PreviewOverlay
      file={file}
      quickItem={type === "quick-item"}
      onClose={close}
      detailsOpen={detailsOpen}
      onDetailsOpenChange={setDetailsOpen}
      stageProps={{
        onClick: (e) => {
          if (e.target === e.currentTarget) close();
        },
      }}
    >
      <div className="media-viewer__card">
        <FileTypeIcon filename={file.filename} size={64} />
        <h2 className="media-viewer__card-title">No preview available</h2>
        <p className="media-viewer__card-meta">
          {formatStorageSize(file.metadata.size ?? file.length)} ·{" "}
          {dayjs(file.uploadDate).format("MMM D, YYYY")}
        </p>
        <Button variant="filled" icon="download" onClick={download}>
          Download
        </Button>
      </div>
    </PreviewOverlay>
  );
};

export default FileInfoPopup;
