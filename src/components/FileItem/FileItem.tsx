import capitalize from "../../utils/capitalize";
import React, { memo, useMemo, useRef, useState } from "react";
import ContextMenu from "../ContextMenu/ContextMenu";
import { useContextMenu } from "../../hooks/contextMenu";
import classNames from "classnames";
import { getFileColor, getFileExtension } from "../../utils/files";
import bytes from "bytes";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { setMainSelect, setMultiSelectMode } from "../../reducers/selected";
import PlayButtonIcon from "../../icons/PlayIcon";
import { setPopupSelect } from "../../reducers/selected";
import ActionsIcon from "../../icons/ActionsIcon";
import { FileInterface } from "../../types/file";
import getBackendURL from "../../utils/getBackendURL";
import dayjs from "dayjs";
import CalendarIcon from "../../icons/CalendarIcon";
import ClockIcon from "../../icons/ClockIcon";
import StorageIcon from "../../icons/StorageIcon";
import { useUtils } from "../../hooks/utils";

interface FileItemProps {
  file: FileInterface;
  storageListMode?: boolean;
}

const FileItem: React.FC<FileItemProps> = memo((props) => {
  const { file } = props;
  const { isStorage } = useUtils();
  const elementSelected = useAppSelector((state) => {
    if (state.selected.mainSection.type !== "file") return false;
    return state.selected.mainSection.id === file._id;
  });
  const elementMultiSelected = useAppSelector((state) => {
    if (!state.selected.multiSelectMode) return false;
    const selected = state.selected.multiSelectMap[file._id];
    return selected && selected.type === "file";
  });
  const multiSelectMode = useAppSelector(
    (state) => state.selected.multiSelectMode
  );
  const listView = useAppSelector((state) => state.general.listView);
  const thumbnailURL = `${getBackendURL()}/file-service/thumbnail/${
    file.metadata.thumbnailID
  }`;
  const hasThumbnail = file.metadata.hasThumbnail;
  const [thumbnailLoaded, setThumbnailLoaded] = useState(false);
  const dispatch = useAppDispatch();
  const lastSelected = useRef(0);
  const {
    onContextMenu,
    closeContextMenu,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    clickStopPropagation,
    ...contextMenuState
  } = useContextMenu();
  const fileExtension = getFileExtension(file.filename, listView ? 3 : 4);

  const imageColor = getFileColor(file.filename);

  const formattedFilename = capitalize(file.filename);

  const formattedCreatedDate = useMemo(
    () => dayjs(file.uploadDate).format("MM/DD/YY hh:mma"),
    [file.uploadDate]
  );

  const fileClick = (e: React.MouseEvent<HTMLDivElement, MouseEvent>) => {
    const multiSelectKey = e.metaKey || e.ctrlKey;

    if (multiSelectMode || multiSelectKey) {
      dispatch(
        setMultiSelectMode([
          {
            type: "file",
            id: file._id,
            file: file,
            folder: null,
          },
        ])
      );
      return;
    }

    const currentDate = Date.now();

    if (!elementSelected) {
      dispatch(
        setMainSelect({ file, id: file._id, type: "file", folder: null })
      );
      lastSelected.current = Date.now();
      return;
    }

    if (currentDate - lastSelected.current < 1500) {
      dispatch(setPopupSelect({ type: "file", file }));
    }

    lastSelected.current = Date.now();
  };

  if (props.storageListMode) {
    return (
      <tr
        className={classNames("drive-file-row drive-storage-file-row", {
          "drive-file-row--selected": elementSelected || elementMultiSelected,
        })}
        onClick={fileClick}
        onContextMenu={onContextMenu}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        <td>
          <div className="drive-storage-file-row__name">
            <span style={{ backgroundColor: imageColor }}>
              {fileExtension.slice(0, 3)}
            </span>
            <p title={formattedFilename}>{formattedFilename}</p>
          </div>
        </td>
        <td>{bytes(file.length)}</td>
        <td>
          <div className="drive-storage-file-row__actions">
            {contextMenuState.selected && (
              <div onClick={clickStopPropagation}>
                <ContextMenu
                  quickItemMode={false}
                  contextSelected={contextMenuState}
                  closeContext={closeContextMenu}
                  file={file}
                />
              </div>
            )}
            <button
              type="button"
              className="drive-card-action"
              aria-label={`Actions for ${formattedFilename}`}
              onClick={onContextMenu}
            >
              <ActionsIcon />
            </button>
          </div>
        </td>
      </tr>
    );
  }

  if (listView) {
    return (
      <tr
        className={classNames(
          "drive-file-row text-[14px] font-normal",
          !elementSelected && !elementMultiSelected
            ? ""
            : "drive-file-row--selected animate"
        )}
        onClick={fileClick}
        onContextMenu={onContextMenu}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {/* <ContextMenu parent={props.metadata.parent} contextSelected={props.state.contextSelected} closeContext={props.closeContext} downloadFile={props.downloadFile} file={props} changeEditNameMode={props.changeEditNameMode} closeEditNameMode={props.closeEditNameMode} changeDeleteMode={props.changeDeleteMode} startMovingFile={props.startMovingFile}/> */}
        <td className="p-5">
          <div className="flex items-center fileTextXL:w-[560px] w-[60px] xxs:w-[160px] xs:w-[260px] fileTextXSM:w-[460px] fileTextLG:w-[440px] fileTextMD:w-[240px] desktopMode:w-[160px]">
            <span className="inline-flex items-center mr-[15px] max-w-[27px] min-w-[27px] min-h-[27px] max-h-[27px]">
              <div
                className="h-7 w-7 bg-red-500 rounded-md flex flex-row justify-center items-center"
                style={{ background: imageColor }}
              >
                <span className="font-semibold text-[9.5px] text-white">
                  {fileExtension}
                </span>
              </div>
            </span>
            <p className="m-0 max-h-[30px] overflow-hidden whitespace-nowrap text-ellipsis block">
              {formattedFilename}
            </p>
          </div>
        </td>
        <td className="p-5 hidden fileListShowDetails:table-cell">
          <p className="text-center">{bytes(props.file.length)}</p>
        </td>
        <td className="p-5 hidden fileListShowDetails:table-cell">
          <p className="text-center whitespace-nowrap">
            {formattedCreatedDate}
          </p>
        </td>
        <td>
          <div className="flex justify-center items-center">
            {contextMenuState.selected && (
              <div onClick={clickStopPropagation}>
                <ContextMenu
                  quickItemMode={false}
                  contextSelected={contextMenuState}
                  closeContext={closeContextMenu}
                  file={file}
                />
              </div>
            )}

            {/* <ContextMenu parent={props.metadata.parent} contextSelected={props.state.contextSelected} closeContext={props.closeContext} downloadFile={props.downloadFile} file={props} changeEditNameMode={props.changeEditNameMode} closeEditNameMode={props.closeEditNameMode} changeDeleteMode={props.changeDeleteMode} startMovingFile={props.startMovingFile}/> */}

            <button
              type="button"
              className="drive-card-action"
              aria-label={`Actions for ${formattedFilename}`}
              onClick={onContextMenu}
            >
              <ActionsIcon />
            </button>
          </div>
        </td>
      </tr>
    );
  } else {
    return (
      <div
        className={classNames(
          "drive-file-card cursor-pointer",
          elementSelected || elementMultiSelected
            ? "drive-file-card--selected"
            : ""
        )}
        onClick={fileClick}
        onContextMenu={onContextMenu}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {contextMenuState.selected && (
          <div onClick={clickStopPropagation}>
            <ContextMenu
              quickItemMode={false}
              contextSelected={contextMenuState}
              closeContext={closeContextMenu}
              file={file}
            />
          </div>
        )}
        <div className="drive-file-card__header">
          <div
            className="drive-file-card__type"
            style={{ backgroundColor: imageColor }}
            aria-hidden="true"
          >
            {fileExtension.slice(0, 3)}
          </div>
          <p title={formattedFilename}>{formattedFilename}</p>
          <button
            type="button"
            className="drive-card-action"
            aria-label={`Actions for ${formattedFilename}`}
            onClick={onContextMenu}
          >
            <ActionsIcon />
          </button>
        </div>

        <div className="drive-file-card__preview">
          {hasThumbnail && (
            <div
              className={classNames("drive-file-card__thumbnail", {
                hidden: !thumbnailLoaded,
              })}
            >
              <img
                className="disable-force-touch"
                src={thumbnailURL}
                alt=""
                onLoad={() => setThumbnailLoaded(true)}
              />
              {file.metadata.isVideo && (
                <div className="drive-file-card__play">
                  <PlayButtonIcon />
                </div>
              )}
            </div>
          )}
          {!thumbnailLoaded && (
            <div className="drive-document-preview" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path
                  d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-7-7Zm1 3.5L18.5 10H14V5.5Z"
                  fill={imageColor}
                />
              </svg>
              <span>{fileExtension}</span>
            </div>
          )}
        </div>

        <div className="drive-file-card__footer">
          {isStorage ? <StorageIcon /> : <ClockIcon />}
          <p>
            {isStorage
              ? bytes(file.metadata.size)
              : `Modified ${formattedCreatedDate}`}
          </p>
        </div>
      </div>
    );
  }
});

export default FileItem;
