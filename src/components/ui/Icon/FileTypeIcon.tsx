/**
 * FileTypeIcon - Drive-style coloured file-type glyph.
 *
 *   <FileTypeIcon filename="report.pdf" />        // detects kind from extension
 *   <FileTypeIcon kind="folder" size={20} />
 *   <FileTypeIcon kind="folder" shared />          // shared folder glyph
 *
 * Colours come from the --color-file-* tokens (theme aware). getFileKind()
 * and FILE_KIND_LABELS are exported for list "Type" columns etc.
 */
import Icon from "./Icon";
import { IconName } from "./paths";

export type FileKind =
  | "folder"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "archive"
  | "code"
  | "file";

const EXTENSIONS: Record<Exclude<FileKind, "folder" | "file">, string[]> = {
  image: ["jpg", "jpeg", "png", "gif", "webp", "bmp", "svg", "heic", "heif", "tif", "tiff", "ico", "avif", "raw"],
  video: ["mp4", "mov", "avi", "mkv", "webm", "m4v", "wmv", "flv", "mpeg", "mpg", "3gp"],
  audio: ["mp3", "wav", "flac", "aac", "ogg", "m4a", "wma", "opus", "aiff"],
  pdf: ["pdf"],
  document: ["doc", "docx", "odt", "rtf", "txt", "md", "pages", "tex"],
  spreadsheet: ["xls", "xlsx", "ods", "csv", "tsv", "numbers"],
  presentation: ["ppt", "pptx", "odp", "key"],
  archive: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "iso", "dmg"],
  code: ["js", "jsx", "ts", "tsx", "json", "html", "css", "scss", "py", "java", "c", "cpp", "h", "cs", "go", "rs", "rb", "php", "sh", "yml", "yaml", "xml", "sql", "kt", "swift"],
};

const KIND_BY_EXTENSION = new Map<string, FileKind>();
(Object.keys(EXTENSIONS) as (keyof typeof EXTENSIONS)[]).forEach((kind) =>
  EXTENSIONS[kind].forEach((ext) => KIND_BY_EXTENSION.set(ext, kind))
);

export const getFileKind = (filename = ""): FileKind => {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "file";
  return KIND_BY_EXTENSION.get(filename.slice(dot + 1).toLowerCase()) || "file";
};

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  folder: "Folder",
  image: "Image",
  video: "Video",
  audio: "Audio",
  pdf: "PDF",
  document: "Document",
  spreadsheet: "Spreadsheet",
  presentation: "Presentation",
  archive: "Archive",
  code: "Code",
  file: "File",
};

const ICON_BY_KIND: Record<FileKind, IconName> = {
  folder: "folder",
  image: "image",
  video: "video",
  audio: "audio",
  pdf: "pdf",
  document: "document",
  spreadsheet: "spreadsheet",
  presentation: "presentation",
  archive: "archive",
  code: "code",
  file: "file",
};

const COLOR_BY_KIND: Record<FileKind, string> = {
  folder: "var(--color-file-folder)",
  image: "var(--color-file-image)",
  video: "var(--color-file-video)",
  audio: "var(--color-file-audio)",
  pdf: "var(--color-file-pdf)",
  document: "var(--color-file-document)",
  spreadsheet: "var(--color-file-spreadsheet)",
  presentation: "var(--color-file-presentation)",
  archive: "var(--color-file-archive)",
  code: "var(--color-file-code)",
  file: "var(--color-file-generic)",
};

export const fileKindColor = (kind: FileKind) => COLOR_BY_KIND[kind];

export interface FileTypeIconProps {
  kind?: FileKind;
  filename?: string;
  shared?: boolean;
  size?: number;
  className?: string;
  /** Accessible label; decorative when omitted. */
  title?: string;
}

const FileTypeIcon = ({
  kind,
  filename,
  shared = false,
  size = 24,
  className,
  title,
}: FileTypeIconProps) => {
  const resolved = kind || getFileKind(filename);
  const name: IconName =
    resolved === "folder" && shared ? "folder-shared" : ICON_BY_KIND[resolved];
  return (
    <Icon
      name={name}
      filled
      size={size}
      title={title}
      className={className ? `ui-file-icon ${className}` : "ui-file-icon"}
      style={{ color: COLOR_BY_KIND[resolved], flex: "none" }}
      data-kind={resolved}
    />
  );
};

export default FileTypeIcon;
