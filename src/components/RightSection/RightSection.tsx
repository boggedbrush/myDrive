import bytes from "bytes";
import { memo, useMemo } from "react";
import { useDispatch } from "react-redux";
import { getFileColor, getFileExtension } from "../../utils/files";
import { useAppSelector } from "../../hooks/store";
import { resetSelected } from "../../reducers/selected";
import CloseIcon from "../../icons/CloseIcon";
import dayjs from "dayjs";

const RightSection = memo(() => {
  const selectedItem = useAppSelector((state) => state.selected.mainSection);
  const dispatch = useDispatch();

  const formattedName = useMemo(() => {
    if (!selectedItem.id) return "";
    const name = selectedItem.file?.filename || selectedItem.folder?.name || "";
    const maxLength = 66;
    const ellipsis = "...";
    if (name.length <= maxLength) {
      return name;
    }

    const startLength = Math.ceil((maxLength - ellipsis.length) / 2);
    const endLength = Math.floor((maxLength - ellipsis.length) / 2);

    const start = name.slice(0, startLength);
    const end = name.slice(-endLength);

    return `${start}${ellipsis}${end}`;
  }, [
    selectedItem?.id,
    selectedItem?.file?.filename,
    selectedItem?.folder?.name,
  ]);

  const formattedDate = useMemo(() => {
    const date =
      selectedItem.file?.uploadDate || selectedItem.folder?.createdAt;
    return dayjs(date).format("MM/DD/YYYY");
  }, [selectedItem?.file?.uploadDate, selectedItem.folder?.createdAt]);

  const fileSize = bytes(selectedItem.file?.length || 0);

  const fileExtension = (() => {
    if (!selectedItem?.file?.filename) return null;
    return getFileExtension(selectedItem.file.filename);
  })();

  const reset = () => {
    dispatch(resetSelected());
  };

  const bannerBackgroundColor = (() => {
    if (selectedItem.file) {
      return getFileColor(selectedItem.file.filename);
    } else if (selectedItem.folder) {
      return "#3c85ee";
    } else {
      return "#3c85ee";
    }
  })();

  const bannerText = (() => {
    if (selectedItem.file) {
      return getFileExtension(selectedItem.file.filename);
    } else if (selectedItem.folder) {
      return "Folder";
    } else {
      return "";
    }
  })();

  if (selectedItem.id === "") return null;

  return (
    <div className="drive-right-section drive-details-panel !hidden desktopMode:!flex right-0 relative">
      <div className="drive-details w-full flex flex-col justify-between">
        <div>
          <div
            className="drive-details__banner"
            style={{ borderColor: bannerBackgroundColor }}
          >
            <div
              className="drive-details__type"
              style={{ background: bannerBackgroundColor }}
            >
              {bannerText}
            </div>
            <button
              type="button"
              className="drive-details__close"
              aria-label="Close details"
              onClick={reset}
            >
              <CloseIcon />
            </button>
          </div>
          <div className="drive-details__name">
            <p>{formattedName}</p>
          </div>

          <div className="drive-details__information">
            <p className="drive-details__heading">Information</p>
            <div>
              <div className="drive-details__row">
                <span>Type</span>
                <span>{selectedItem.file ? fileExtension : "Folder"}</span>
              </div>
              <div
                className="drive-details__row"
                style={
                  !selectedItem.file
                    ? { display: "none" }
                    : { display: "flex" }
                }
              >
                <span>Size</span>
                <span>{fileSize}</span>
              </div>
              <div className="drive-details__row">
                <span>Created</span>
                <span>{formattedDate}</span>
              </div>
              <div
                className="drive-details__row"
                style={
                  !selectedItem.file
                    ? { display: "none" }
                    : { display: "flex" }
                }
              >
                <span>Access</span>
                <span>
                  {selectedItem.file?.metadata.link ? "Public" : "Private"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

export default RightSection;
