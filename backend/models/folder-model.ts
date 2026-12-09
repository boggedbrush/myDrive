/**
 * A folder as the services and the HTTP API see it: the document shape of
 * myDrive 4.x, built from a row of the folders table (see
 * db/postgres/folderDB.ts). parentList is derived from the folder tree.
 */
export interface FolderInterface {
  _id: string;
  name: string;
  /** "/" or the id of the parent folder. */
  parent: string;
  owner: string;
  createdAt: Date;
  updatedAt: Date;
  /** ["/", ...ids of the folders above, root first]. */
  parentList: string[];
  /** true in the trash; null right after a restore; else missing. */
  trashed?: boolean | null;
  trashedAt?: Date;
  trashedWith?: string;
  deleting?: string;
  toJSON(): Record<string, unknown>;
}

export class FolderDoc implements FolderInterface {
  _id: string;
  name: string;
  parent: string;
  owner: string;
  createdAt: Date;
  updatedAt: Date;
  parentList: string[];
  trashed?: boolean | null;
  trashedAt?: Date;
  trashedWith?: string;
  deleting?: string;

  constructor(fields: Omit<FolderInterface, "toJSON">) {
    this._id = fields._id;
    this.name = fields.name;
    this.parent = fields.parent;
    this.owner = fields.owner;
    this.createdAt = fields.createdAt;
    this.updatedAt = fields.updatedAt;
    this.parentList = fields.parentList;
    if (fields.trashed !== undefined) this.trashed = fields.trashed;
    if (fields.trashedAt) this.trashedAt = fields.trashedAt;
    if (fields.trashedWith) this.trashedWith = fields.trashedWith;
    if (fields.deleting) this.deleting = fields.deleting;
  }

  /** The response shape of 4.x (without the internal deletion claim). */
  toJSON() {
    return {
      _id: this._id,
      name: this.name,
      parent: this.parent,
      owner: this.owner,
      parentList: this.parentList,
      ...(this.trashed ? { trashed: true } : {}),
      ...(this.trashed === null ? { trashed: null } : {}),
      ...(this.trashedAt ? { trashedAt: this.trashedAt } : {}),
      ...(this.trashedWith ? { trashedWith: this.trashedWith } : {}),
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      __v: 0,
    };
  }
}

/** Same rule as the 4.x schema validator (length in UTF-16 code units). */
export const validFolderName = (name: unknown): name is string =>
  typeof name === "string" && name.length > 0 && name.length < 256;
