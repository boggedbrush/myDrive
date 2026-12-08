import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import {
  downloadPublicFileAPI,
  getPublicFileInfoAPI,
} from "../../api/filesAPI";
import { toast } from "react-toastify";
import dayjs from "dayjs";
import { FileInterface } from "../../types/file";
import bytes from "bytes";
import {
  Button,
  FILE_KIND_LABELS,
  FileTypeIcon,
  getFileKind,
  Icon,
  IconButton,
  Logo,
  SnackbarContainer,
  Skeleton,
} from "../ui";
import type { IconName } from "../ui";

const PublicDownloadPage = () => {
  const [file, setFile] = useState<FileInterface | null>(null);
  const [failed, setFailed] = useState(false);
  const params = useParams();

  const getFile = useCallback(async () => {
    try {
      const id = params.id!;
      const tempToken = params.tempToken!;
      const fileResponse = await getPublicFileInfoAPI(id, tempToken);
      setFile(fileResponse);
    } catch (e) {
      console.log("Error getting publicfile info", e);
      setFailed(true);
      toast.error("Error getting public file");
    }
  }, [params.id, params.tempToken]);

  const downloadItem = () => {
    const id = params.id!;
    const tempToken = params.tempToken!;
    downloadPublicFileAPI(id, tempToken);
  };

  const permissionText = (() => {
    if (!file) return "";
    if (file.metadata.linkType === "one") {
      return `Temporary`;
    } else if (file.metadata.linkType === "public") {
      return "Public";
    } else {
      return "Private";
    }
  })();

  const copyName = () => {
    navigator.clipboard.writeText(file!.filename);
    toast.success("Filename Copied");
  };

  useEffect(() => {
    getFile();
  }, [getFile]);

  const topBar = (
    <header className="public-bar">
      <Link to="/" className="public-bar__brand" aria-label="myDrive home">
        <Logo size={32} />
      </Link>
      {file && (
        <>
          <div className="public-bar__file">
            <FileTypeIcon filename={file.filename} size={24} />
            <span className="public-bar__name" title={file.filename}>
              {file.filename}
            </span>
          </div>
          <Button
            icon="download"
            onClick={downloadItem}
            className="public-bar__download"
          >
            Download
          </Button>
          <IconButton
            icon="download"
            label="Download"
            variant="filled"
            onClick={downloadItem}
            className="public-bar__download-icon"
          />
        </>
      )}
    </header>
  );

  if (!file) {
    return (
      <div className="public-page">
        {topBar}
        <main className="public-stage">
          {failed ? (
            <section className="public-card public-card--message">
              <span className="public-card__badge">
                <Icon name="error" size={40} filled />
              </span>
              <h1 className="public-card__title">
                This link has expired or does not exist
              </h1>
              <p className="public-card__text">
                The file may have been removed, or the link was a one-time link
                that has already been used. Ask the owner to share it again.
              </p>
              <Button variant="tonal" onClick={() => (window.location.href = "/")}>
                Go to myDrive
              </Button>
            </section>
          ) : (
            <section
              className="public-card"
              aria-busy="true"
              aria-label="Loading file"
            >
              <Skeleton variant="circle" width={88} height={88} />
              <Skeleton width="60%" height={28} />
              <Skeleton width="40%" height={18} />
              <Skeleton variant="rounded" width="100%" height={96} />
            </section>
          )}
        </main>
        <SnackbarContainer />
      </div>
    );
  }

  const formattedDate = dayjs(file.uploadDate).format("MMM D, YYYY, h:mm A");
  const fileSize = bytes(file.metadata.size) ?? "Unknown";
  const kindLabel = FILE_KIND_LABELS[getFileKind(file.filename)];

  const linkIcon: IconName =
    file.metadata.linkType === "public" ? "public" : "lock";

  const details: { icon: IconName; label: string; value: string }[] = [
    { icon: "file", label: "Type", value: kindLabel },
    { icon: "storage", label: "Size", value: fileSize },
    { icon: "recent", label: "Uploaded", value: formattedDate },
    { icon: linkIcon, label: "Link", value: permissionText },
  ];

  return (
    <div className="public-page">
      {topBar}
      <main className="public-stage">
        <section className="public-card" aria-label="File">
          <FileTypeIcon
            filename={file.filename}
            size={88}
            className="public-card__icon"
          />
          <h1 className="public-card__title" title={file.filename}>
            {file.filename}
          </h1>
          <p className="public-card__text">No preview available</p>

          <dl className="public-card__details">
            {details.map((d) => (
              <div key={d.label} className="public-card__detail">
                <Icon name={d.icon} size={20} />
                <dt>{d.label}</dt>
                <dd>{d.value}</dd>
              </div>
            ))}
          </dl>

          {file.metadata.linkType === "one" && (
            <p className="public-card__notice">
              <Icon name="info" size={18} />
              This is a one-time link. It stops working after the file has been
              downloaded.
            </p>
          )}

          <div className="public-card__actions">
            <Button icon="download" onClick={downloadItem}>
              Download
            </Button>
            <Button variant="outlined" icon="copy" onClick={copyName}>
              Copy name
            </Button>
          </div>
        </section>
      </main>
      <SnackbarContainer />
    </div>
  );
};

export default PublicDownloadPage;
