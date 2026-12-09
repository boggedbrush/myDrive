/**
 * Turns the documents of a myDrive 4.x MongoDB database into rows of the
 * PostgreSQL schema (db/migrations), without touching either database.
 *
 * The documents are what the MongoDB driver returns (or EJSON.parse of a
 * dump): ids may be ObjectId objects or strings, numbers may be Int32 /
 * Double / Long wrappers, binary values BSON Binary. Nothing from the
 * mongodb package is imported here; values are recognised by shape.
 *
 * What is copied verbatim, because files and sessions depend on it: ids,
 * the bcrypt password hash, the wrapped key (privateKey/publicKey), stored
 * refresh and video tokens, IVs, filePath, s3ID, thumbnail paths, links.
 *
 * What is repaired, and reported as a warning:
 * - a folder or file whose parent folder does not exist (or belongs to
 *   another user) goes to the root;
 * - a folder that is its own ancestor (a cycle) goes to the root;
 * - deletion claims (`deleting`) of a deletion that was interrupted are
 *   cleared, so the items can be deleted again;
 * - a thumbnailID that is "" or names no thumbnail becomes no reference
 *   (hasThumbnail is kept);
 * - an email with upper case or surrounding spaces is lowercased and
 *   trimmed (4.x stored it that way; logins look it up that way);
 * - a missing createdAt/updatedAt is taken from the id's timestamp;
 * - a session token without uuid gets "unknown", as the server does.
 *
 * What cannot be imported is an error: a record without a valid id, an item
 * whose owner does not exist, a file without IV, a file or thumbnail whose
 * data is in GridFS (DB_TYPE=mongo, no longer supported: no filePath and no
 * s3ID), names outside 1..255 characters, two users with the same email.
 */

// Documents as the driver returns them: any shape, checked field by field.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Doc = Record<string, any>;

export interface Issue {
  collection: string;
  id: string;
  message: string;
}

export class ImportReport {
  warnings: Issue[] = [];
  errors: Issue[] = [];
  warn(collection: string, id: unknown, message: string) {
    this.warnings.push({ collection, id: String(id), message });
  }
  error(collection: string, id: unknown, message: string) {
    this.errors.push({ collection, id: String(id), message });
  }
}

export interface UserRow {
  id: string;
  email: string;
  password: string;
  private_key: string | null;
  public_key: string | null;
  email_verified: boolean | null;
  email_token: string | null;
  password_reset_token: string | null;
  password_last_modified: number | null;
  tokens_valid_after: number | null;
  created_at: Date;
  updated_at: Date;
}

export interface TokenRow {
  user_id: string;
  token: string;
  uuid: string;
  time: number;
  sid: string | null;
  rotated_at: number | null;
}

export interface FolderRow {
  id: string;
  owner_id: string;
  parent_id: string | null;
  name: string;
  created_at: Date;
  updated_at: Date;
  trashed: boolean;
  trashed_at: Date | null;
  trashed_with: string | null;
}

export interface ThumbnailRow {
  id: string;
  owner_id: string;
  name: string;
  path: string | null;
  s3_id: string | null;
  iv: Buffer | null;
  created_at: Date;
  updated_at: Date;
}

export interface FileRow {
  id: string;
  owner_id: string;
  parent_id: string | null;
  filename: string;
  length: number;
  chunk_size: number | null;
  upload_date: Date;
  size: number;
  iv: Buffer;
  has_thumbnail: boolean;
  is_video: boolean;
  thumbnail_id: string | null;
  link_type: string | null;
  link: string | null;
  file_path: string | null;
  s3_id: string | null;
  trashed: boolean;
  trashed_at: Date | null;
  trashed_with: string | null;
  processing_file: boolean;
}

// ------------------------------------------------------------ BSON values

const HEX_ID = /^[0-9a-fA-F]{24}$/;

/** The members of BSON values (ObjectId, Long, Int32, Double, Binary) used here. */
interface BsonValue {
  toHexString?: unknown;
  toNumber?: unknown;
  valueOf?: unknown;
  _bsontype?: unknown;
  value?: unknown;
  buffer?: unknown;
  position?: unknown;
  type?: unknown;
  data?: unknown;
}

/** A 24-hex id (ObjectId object or string), lowercased; else null. */
export const idOf = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") {
    const v = value as BsonValue;
    if (typeof v.toHexString === "function") return String(v.toHexString()).toLowerCase();
  }
  if (typeof value === "string" && HEX_ID.test(value)) return value.toLowerCase();
  return null;
};

/** Seconds since the epoch in an ObjectId (its first 4 bytes), as a Date. */
export const idTime = (id: string) => new Date(parseInt(id.slice(0, 8), 16) * 1000);

export const numberOf = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") {
    if (value.trim() === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "object") {
    const v = value as BsonValue;
    if (typeof v.toNumber === "function") return Number(v.toNumber());
    if (typeof v.valueOf === "function") {
      const n = v.valueOf();
      if (typeof n === "number" && Number.isFinite(n)) return n;
    }
  }
  return null;
};

export const dateOf = (value: unknown): Date | null => {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" || typeof value === "number") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
};

export const bufferOf = (value: unknown): Buffer | null => {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "object") {
    const v = value as BsonValue;
    // BSON Binary: .buffer holds the bytes (a Uint8Array / Buffer).
    if (v._bsontype === "Binary" || typeof v.value === "function") {
      const bytes = v.buffer;
      if (bytes instanceof Uint8Array) {
        const length = typeof v.position === "number" ? v.position : bytes.length;
        return Buffer.from(bytes.buffer, bytes.byteOffset, length);
      }
    }
    if (v.type === "Buffer" && Array.isArray(v.data)) return Buffer.from(v.data);
  }
  return null;
};

const stringOf = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

const boolOf = (value: unknown): boolean | null =>
  value === null || value === undefined ? null : value === true;

const validName = (name: unknown): name is string =>
  typeof name === "string" && name.length > 0 && name.length < 256;

// ------------------------------------------------------------ conversion

export const convertUsers = (docs: Doc[], report: ImportReport) => {
  const users: UserRow[] = [];
  const tokens: TokenRow[] = [];
  const videoTokens: TokenRow[] = [];
  const byEmail = new Map<string, string>();

  for (const doc of docs) {
    const id = idOf(doc._id);
    if (!id) {
      report.error("users", doc._id, "the id is not a 24-character hex id");
      continue;
    }
    if (typeof doc.password !== "string" || !doc.password) {
      report.error("users", id, "no password hash");
      continue;
    }
    if (typeof doc.email !== "string" || !doc.email.trim()) {
      report.error("users", id, "no email address");
      continue;
    }
    const email = doc.email.trim().toLowerCase();
    if (email !== doc.email) {
      report.warn("users", id, `email "${doc.email}" stored as "${email}"`);
    }
    if (byEmail.has(email)) {
      report.error("users", id, `email ${email} is also used by user ${byEmail.get(email)}`);
      continue;
    }
    byEmail.set(email, id);

    const created = dateOf(doc.createdAt);
    const updated = dateOf(doc.updatedAt);
    if (!created || !updated) {
      report.warn("users", id, "createdAt/updatedAt missing: taken from the id");
    }
    users.push({
      id,
      email,
      password: doc.password,
      private_key: stringOf(doc.privateKey),
      public_key: stringOf(doc.publicKey),
      email_verified: boolOf(doc.emailVerified),
      email_token: stringOf(doc.emailToken),
      password_reset_token: stringOf(doc.passwordResetToken),
      password_last_modified: numberOf(doc.passwordLastModified),
      tokens_valid_after: numberOf(doc.tokensValidAfter),
      created_at: created ?? updated ?? idTime(id),
      updated_at: updated ?? created ?? idTime(id),
    });

    const tokenRows = (list: unknown, kind: string) => {
      const rows: TokenRow[] = [];
      for (const t of Array.isArray(list) ? list : []) {
        if (!t || typeof t.token !== "string" || !t.token) {
          report.warn("users", id, `a ${kind} entry without token was dropped`);
          continue;
        }
        const time = numberOf(t.time);
        if (time === null) {
          report.warn("users", id, `a ${kind} entry without time was dropped`);
          continue;
        }
        rows.push({
          user_id: id,
          token: t.token,
          uuid: typeof t.uuid === "string" && t.uuid ? t.uuid : "unknown",
          time,
          sid: typeof t.sid === "string" && t.sid ? t.sid : null,
          rotated_at: numberOf(t.rotatedAt),
        });
      }
      return rows;
    };
    tokens.push(...tokenRows(doc.tokens, "tokens"));
    videoTokens.push(...tokenRows(doc.tempTokens, "tempTokens"));
  }
  return { users, tokens, videoTokens };
};

/**
 * The folder a 4.x item says it is in: its parent field, or (in documents
 * without one) the last id of its parentList. "/" and nothing mean the root.
 */
const parentOf = (parent: unknown, parentList: unknown): { id: string | null; raw: unknown } => {
  if (parent !== undefined && parent !== null && parent !== "") {
    if (parent === "/") return { id: null, raw: parent };
    return { id: idOf(parent), raw: parent };
  }
  let list: unknown[] = [];
  if (Array.isArray(parentList)) list = parentList;
  else if (typeof parentList === "string") list = parentList.split(",");
  const last = list.length ? list[list.length - 1] : "/";
  if (last === "/" || last === undefined || last === null || last === "") return { id: null, raw: "/" };
  return { id: idOf(last), raw: last };
};

export const convertFolders = (docs: Doc[], userIDs: Set<string>, report: ImportReport) => {
  const folders: FolderRow[] = [];
  for (const doc of docs) {
    const id = idOf(doc._id);
    if (!id) {
      report.error("folders", doc._id, "the id is not a 24-character hex id");
      continue;
    }
    const owner = idOf(doc.owner);
    if (!owner || !userIDs.has(owner)) {
      report.error("folders", id, `owner ${String(doc.owner)} is not an imported user`);
      continue;
    }
    if (!validName(doc.name)) {
      report.error("folders", id, "the name is not 1 to 255 characters long");
      continue;
    }
    const parent = parentOf(doc.parent, doc.parentList);
    if (parent.raw !== "/" && parent.raw !== undefined && !parent.id) {
      report.warn("folders", id, `parent "${String(parent.raw)}" is not an id: moved to the root`);
    }
    const created = dateOf(doc.createdAt);
    const updated = dateOf(doc.updatedAt);
    if (!created || !updated) {
      report.warn("folders", id, "createdAt/updatedAt missing: taken from the id");
    }
    if (doc.deleting) {
      report.warn("folders", id, "an interrupted deletion's claim was cleared");
    }
    folders.push({
      id,
      owner_id: owner,
      parent_id: parent.id,
      name: doc.name,
      created_at: created ?? updated ?? idTime(id),
      updated_at: updated ?? created ?? idTime(id),
      trashed: doc.trashed === true,
      trashed_at: doc.trashed === true ? dateOf(doc.trashedAt) : null,
      trashed_with: doc.trashed === true ? idOf(doc.trashedWith) : null,
    });
  }

  // Parents that are not folders of the same owner: to the root.
  const byID = new Map(folders.map((f) => [f.id, f]));
  for (const folder of folders) {
    if (!folder.parent_id) continue;
    const parent = byID.get(folder.parent_id);
    if (!parent || parent.owner_id !== folder.owner_id) {
      report.warn("folders", folder.id, `parent folder ${folder.parent_id} does not exist: moved to the root`);
      folder.parent_id = null;
    }
  }

  // Cycles (a folder that is its own ancestor): cut at the folder where the
  // walk comes back to, which goes to the root.
  const state = new Map<string, "visiting" | "done">();
  for (const start of folders) {
    const path: FolderRow[] = [];
    let current: FolderRow | undefined = start;
    while (current && !state.has(current.id)) {
      state.set(current.id, "visiting");
      path.push(current);
      current = current.parent_id ? byID.get(current.parent_id) : undefined;
    }
    if (current && state.get(current.id) === "visiting") {
      report.warn("folders", current.id, "the folder is inside itself (a cycle): moved to the root");
      current.parent_id = null;
    }
    for (const f of path) state.set(f.id, "done");
  }
  return folders;
};

export const convertThumbnails = (docs: Doc[], userIDs: Set<string>, report: ImportReport) => {
  const thumbnails: ThumbnailRow[] = [];
  for (const doc of docs) {
    const id = idOf(doc._id);
    if (!id) {
      report.error("thumbnails", doc._id, "the id is not a 24-character hex id");
      continue;
    }
    const owner = idOf(doc.owner);
    if (!owner || !userIDs.has(owner)) {
      report.error("thumbnails", id, `owner ${String(doc.owner)} is not an imported user`);
      continue;
    }
    const path = stringOf(doc.path);
    const s3ID = stringOf(doc.s3ID);
    if (!path && !s3ID) {
      report.error("thumbnails", id, "no path and no s3ID (thumbnail stored in the database, not supported)");
      continue;
    }
    const created = dateOf(doc.createdAt);
    const updated = dateOf(doc.updatedAt);
    thumbnails.push({
      id,
      owner_id: owner,
      name: typeof doc.name === "string" ? doc.name : "",
      path,
      s3_id: s3ID,
      iv: bufferOf(doc.IV),
      created_at: created ?? updated ?? idTime(id),
      updated_at: updated ?? created ?? idTime(id),
    });
  }
  return thumbnails;
};

/** What convertFile needs to know about the rows imported before files. */
export interface FileContext {
  userIDs: Set<string>;
  /** folder id -> owner id */
  folderOwners: Map<string, string>;
  thumbnailIDs: Set<string>;
}

export const convertFile = (doc: Doc, context: FileContext, report: ImportReport): FileRow | null => {
  const id = idOf(doc._id);
  if (!id) {
    report.error("fs.files", doc._id, "the id is not a 24-character hex id");
    return null;
  }
  const m: Doc = doc.metadata && typeof doc.metadata === "object" ? doc.metadata : {};
  const owner = idOf(m.owner);
  if (!owner || !context.userIDs.has(owner)) {
    report.error("fs.files", id, `owner ${String(m.owner)} is not an imported user`);
    return null;
  }
  if (!validName(doc.filename)) {
    report.error("fs.files", id, "the file name is not 1 to 255 characters long");
    return null;
  }
  const iv = bufferOf(m.IV);
  if (!iv) {
    report.error("fs.files", id, "no IV: the file cannot be decrypted");
    return null;
  }
  const filePath = stringOf(m.filePath);
  const s3ID = stringOf(m.s3ID);
  if (!filePath && !s3ID) {
    report.error("fs.files", id, "no filePath and no s3ID (data in GridFS, DB_TYPE=mongo, not supported)");
    return null;
  }
  const length = numberOf(doc.length);
  if (length === null) {
    report.error("fs.files", id, "no length");
    return null;
  }
  const uploadDate = dateOf(doc.uploadDate);
  if (!uploadDate) report.warn("fs.files", id, "uploadDate missing: taken from the id");

  let size = numberOf(m.size);
  if (size === null) {
    report.warn("fs.files", id, "metadata.size missing: the stored length is used");
    size = length;
  }

  const parent = parentOf(m.parent, m.parentList);
  let parentID = parent.id;
  if (parent.raw !== "/" && parent.raw !== undefined && !parentID) {
    report.warn("fs.files", id, `parent "${String(parent.raw)}" is not an id: moved to the root`);
  }
  if (parentID && context.folderOwners.get(parentID) !== owner) {
    report.warn("fs.files", id, `parent folder ${parentID} does not exist: moved to the root`);
    parentID = null;
  }

  let thumbnailID = idOf(m.thumbnailID);
  if (thumbnailID && !context.thumbnailIDs.has(thumbnailID)) {
    report.warn("fs.files", id, `thumbnail ${thumbnailID} does not exist: reference dropped`);
    thumbnailID = null;
  } else if (!thumbnailID && m.thumbnailID && m.hasThumbnail) {
    report.warn("fs.files", id, `thumbnailID "${String(m.thumbnailID)}" is not an id: reference dropped`);
  }

  if (m.deleting) report.warn("fs.files", id, "an interrupted deletion's claim was cleared");

  const linkType = m.linkType === "one" || m.linkType === "public" ? m.linkType : null;
  if (m.linkType && !linkType) report.warn("fs.files", id, `unknown linkType "${String(m.linkType)}" dropped`);

  return {
    id,
    owner_id: owner,
    parent_id: parentID,
    filename: doc.filename,
    length,
    chunk_size: numberOf(doc.chunkSize),
    upload_date: uploadDate ?? idTime(id),
    size,
    iv,
    has_thumbnail: m.hasThumbnail === true,
    is_video: m.isVideo === true,
    thumbnail_id: thumbnailID,
    link_type: linkType,
    link: linkType ? stringOf(m.link) : null,
    file_path: filePath,
    s3_id: s3ID,
    trashed: m.trashed === true,
    trashed_at: m.trashed === true ? dateOf(m.trashedAt) : null,
    trashed_with: m.trashed === true ? idOf(m.trashedWith) : null,
    processing_file: m.processingFile === true,
  };
};
