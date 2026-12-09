/**
 * A file as the services and the HTTP API see it: the document shape of
 * myDrive 4.x (fs.files in MongoDB), built from a row of the files table
 * (see db/postgres/fileDB.ts). parentList is not stored; it is derived from
 * the folder tree when the file is read.
 */
export interface FileMetadateInterface {
  owner: string;
  /** "/" or the id of the folder the file is in. */
  parent: string;
  /** "/" followed by the ids of the folders above the file, comma-joined. */
  parentList: string;
  hasThumbnail: boolean;
  isVideo: boolean;
  thumbnailID?: string;
  size: number;
  IV: Buffer;
  linkType?: "one" | "public";
  link?: string;
  filePath?: string;
  s3ID?: string;
  trashed?: boolean | null;
  trashedAt?: Date;
  trashedWith?: string;
  processingFile?: boolean;
  deleting?: string;
}

export interface FileInterface {
  _id: string;
  length: number;
  chunkSize?: number;
  uploadDate: Date;
  filename: string;
  metadata: FileMetadateInterface;
  toJSON(): Record<string, unknown>;
}

export class FileDoc implements FileInterface {
  _id: string;
  length: number;
  chunkSize?: number;
  uploadDate: Date;
  filename: string;
  metadata: FileMetadateInterface;

  constructor(fields: Omit<FileInterface, "toJSON">) {
    this._id = fields._id;
    this.length = fields.length;
    if (fields.chunkSize !== undefined) this.chunkSize = fields.chunkSize;
    this.uploadDate = fields.uploadDate;
    this.filename = fields.filename;
    this.metadata = fields.metadata;
  }

  /**
   * The response shape of 4.x. Where and how the file is stored (filePath,
   * s3ID, IV) and the deletion claim are never sent.
   */
  toJSON() {
    const m = this.metadata;
    const metadata: Record<string, unknown> = {
      owner: m.owner,
      parent: m.parent,
      parentList: m.parentList,
      hasThumbnail: m.hasThumbnail,
      isVideo: m.isVideo,
      thumbnailID: m.thumbnailID ?? "",
      size: m.size,
    };
    if (m.linkType) metadata.linkType = m.linkType;
    if (m.link) metadata.link = m.link;
    // Missing when never trashed, null right after a restore (as 4.x).
    if (m.trashed) metadata.trashed = true;
    else if (m.trashed === null) metadata.trashed = null;
    if (m.trashedAt) metadata.trashedAt = m.trashedAt;
    if (m.trashedWith) metadata.trashedWith = m.trashedWith;
    if (m.processingFile) metadata.processingFile = true;
    return {
      _id: this._id,
      filename: this.filename,
      uploadDate: this.uploadDate,
      length: this.length,
      ...(this.chunkSize !== undefined ? { chunkSize: this.chunkSize } : {}),
      metadata,
      __v: 0,
    };
  }
}

/** Same rule as the 4.x schema validator (length in UTF-16 code units). */
export const validFileName = (name: unknown): name is string =>
  typeof name === "string" && name.length > 0 && name.length < 256;
