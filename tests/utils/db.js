/**
 * Direct access to the test database for assertions on stored data and for
 * setting up states the HTTP API cannot produce.
 *
 * It does not use the backend's code: rows are read with plain SQL and
 * returned in the document shape of myDrive 4.x (fs.files / folders / users
 * / thumbnails), so assertions written against stored documents keep their
 * meaning. parentList is derived here, independently of the backend, by
 * walking the folders table upwards.
 *
 * Conventions of the returned shape:
 * - ids are 24-character hex strings (_id, owner, parent, ...);
 * - a column that is NULL is a missing field (undefined), as a field that
 *   4.x $unset;
 * - trashed is true, or null when the item is not in the trash (the value
 *   4.x wrote on restore; the table stores a boolean, so "never trashed"
 *   and "restored" are the same state);
 * - processingFile appears only when true; thumbnailID is "" when unset.
 *
 * Writes take the same shape and translate each field through a fixed
 * column map; an unknown field throws, so a test cannot silently set
 * nothing. Every value is passed as a query parameter.
 */
const crypto = require("crypto");
const { Pool } = require("pg");
const { registerCleanup } = require("./cleanup");

let pool = null;
const getPool = () => {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    // Idle connections are ended when the test database is dropped.
    pool.on("error", () => {});
    const own = pool;
    registerCleanup(async () => {
      await own.end();
      if (pool === own) pool = null;
    });
  }
  return pool;
};

const query = async (text, params = []) => (await getPool().query(text, params)).rows;

const newId = () => crypto.randomBytes(12).toString("hex");

const num = (value) => (value === null || value === undefined ? value : Number(value));
const defined = (object) =>
  Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined && v !== null));

/** ids of the folders from the top of the tree down to folderID (inclusive). */
const folderChain = async (folderID) => {
  if (!folderID) return [];
  const rows = await query(
    `WITH RECURSIVE up (id, parent_id, depth) AS (
       SELECT id, parent_id, 0 FROM folders WHERE id = $1
       UNION ALL
       SELECT f.id, f.parent_id, up.depth + 1
         FROM folders f JOIN up ON f.id = up.parent_id
        WHERE up.depth < 10000
     )
     SELECT id FROM up ORDER BY depth DESC`,
    [folderID]
  );
  return rows.map((r) => r.id);
};

// ---------------------------------------------------------------- reading

const toFile = async (row) => {
  if (!row) return null;
  const chain = await folderChain(row.parent_id);
  return defined({
    _id: row.id,
    filename: row.filename,
    uploadDate: row.upload_date,
    length: num(row.length),
    chunkSize: row.chunk_size,
    metadata: {
      ...defined({
        owner: row.owner_id,
        parent: row.parent_id ?? "/",
        parentList: ["/", ...chain].join(","),
        hasThumbnail: row.has_thumbnail,
        isVideo: row.is_video,
        thumbnailID: row.thumbnail_id ?? "",
        size: num(row.size),
        IV: row.iv,
        linkType: row.link_type,
        link: row.link,
        filePath: row.file_path,
        s3ID: row.s3_id,
        trashedAt: row.trashed_at,
        trashedWith: row.trashed_with,
        processingFile: row.processing_file || undefined,
        deleting: row.deleting,
      }),
      trashed: row.trashed ? true : null,
    },
  });
};

const toFolder = async (row) => {
  if (!row) return null;
  return {
    ...defined({
      _id: row.id,
      name: row.name,
      parent: row.parent_id ?? "/",
      owner: row.owner_id,
      parentList: ["/", ...(await folderChain(row.parent_id))],
      trashedAt: row.trashed_at,
      trashedWith: row.trashed_with,
      deleting: row.deleting,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }),
    trashed: row.trashed ? true : null,
  };
};

const toToken = (row) =>
  defined({ token: row.token, uuid: row.uuid, time: num(row.time), sid: row.sid, rotatedAt: num(row.rotated_at) });

const toUser = async (row) => {
  if (!row) return null;
  const tokens = await query("SELECT * FROM refresh_tokens WHERE user_id = $1 ORDER BY id", [row.id]);
  const tempTokens = await query("SELECT * FROM video_tokens WHERE user_id = $1 ORDER BY id", [row.id]);
  return {
    ...defined({
      _id: row.id,
      email: row.email,
      password: row.password,
      privateKey: row.private_key,
      publicKey: row.public_key,
      emailVerified: row.email_verified,
      emailToken: row.email_token,
      passwordResetToken: row.password_reset_token,
      passwordLastModified: num(row.password_last_modified),
      tokensValidAfter: num(row.tokens_valid_after),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }),
    tokens: tokens.map(toToken),
    tempTokens: tempTokens.map(toToken),
  };
};

const toThumbnail = (row) =>
  row &&
  defined({
    _id: row.id,
    name: row.name,
    owner: row.owner_id,
    path: row.path,
    s3ID: row.s3_id,
    IV: row.iv,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

// ---------------------------------------------------------------- filters

/**
 * WHERE clause from { field: value } with fields from a fixed map. An array
 * value matches any of its elements; parent "/" means the root; `under`
 * matches everything below a folder (what 4.x tests did with a regex on
 * parentList).
 */
const buildWhere = (filter, columns, parentColumn) => {
  const params = [];
  const clauses = [];
  for (const [key, value] of Object.entries(filter || {})) {
    if (value === undefined) continue;
    if (key === "under") {
      params.push(value);
      clauses.push(
        `${parentColumn} IN (WITH RECURSIVE down (id) AS (
           SELECT $${params.length}::text COLLATE "C" UNION
           SELECT f.id FROM folders f JOIN down ON f.parent_id = down.id
         ) SELECT id FROM down)`
      );
      continue;
    }
    const column = columns[key];
    if (!column) throw new Error(`db helper: unknown filter field ${key}`);
    if (column === parentColumn && value === "/") {
      clauses.push(`${column} IS NULL`);
    } else if (Array.isArray(value)) {
      params.push(value);
      clauses.push(`${column} = ANY($${params.length})`);
    } else {
      params.push(value);
      clauses.push(`${column} = $${params.length}`);
    }
  }
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
};

const FILE_FILTER = {
  _id: "id",
  owner: "owner_id",
  parent: "parent_id",
  filename: "filename",
  trashed: "trashed",
};
const FOLDER_FILTER = {
  _id: "id",
  owner: "owner_id",
  parent: "parent_id",
  name: "name",
  trashed: "trashed",
};

const findFiles = async (filter) => {
  const { where, params } = buildWhere(filter, FILE_FILTER, "parent_id");
  const rows = await query(`SELECT * FROM files ${where} ORDER BY id`, params);
  return Promise.all(rows.map(toFile));
};
const countFiles = async (filter) => {
  const { where, params } = buildWhere(filter, FILE_FILTER, "parent_id");
  return Number((await query(`SELECT count(*) AS n FROM files ${where}`, params))[0].n);
};
const findFolders = async (filter) => {
  const { where, params } = buildWhere(filter, FOLDER_FILTER, "parent_id");
  const rows = await query(`SELECT * FROM folders ${where} ORDER BY id`, params);
  return Promise.all(rows.map(toFolder));
};
const countFolders = async (filter) => {
  const { where, params } = buildWhere(filter, FOLDER_FILTER, "parent_id");
  return Number((await query(`SELECT count(*) AS n FROM folders ${where}`, params))[0].n);
};

const file = async (id) => toFile((await query("SELECT * FROM files WHERE id = $1", [String(id)]))[0]);
const findFile = async (filter) => (await findFiles(filter))[0] || null;
const folder = async (id) => toFolder((await query("SELECT * FROM folders WHERE id = $1", [String(id)]))[0]);
const findFolder = async (filter) => (await findFolders(filter))[0] || null;
const user = async (email) => toUser((await query("SELECT * FROM users WHERE email = $1", [email]))[0]);
const userById = async (id) => toUser((await query("SELECT * FROM users WHERE id = $1", [String(id)]))[0]);
const anyUser = async () => toUser((await query("SELECT * FROM users ORDER BY id LIMIT 1"))[0]);
const thumbnail = async (id) => toThumbnail((await query("SELECT * FROM thumbnails WHERE id = $1", [String(id)]))[0]);
const anyThumbnail = async () => toThumbnail((await query("SELECT * FROM thumbnails ORDER BY id LIMIT 1"))[0]);
const countThumbnails = async () => Number((await query("SELECT count(*) AS n FROM thumbnails"))[0].n);

// ---------------------------------------------------------------- writing

const parentValue = (value) => (value === "/" || value === null || value === undefined ? null : String(value));
const ivValue = (value) => (value === undefined || value === null ? value : Buffer.isBuffer(value) ? value : Buffer.from(String(value)));

const FILE_FIELDS = {
  filename: ["filename"],
  uploadDate: ["upload_date"],
  length: ["length"],
  "metadata.parent": ["parent_id", parentValue],
  "metadata.hasThumbnail": ["has_thumbnail", Boolean],
  "metadata.isVideo": ["is_video", Boolean],
  "metadata.thumbnailID": ["thumbnail_id", (v) => v || null],
  "metadata.size": ["size", Number],
  "metadata.IV": ["iv", ivValue],
  "metadata.linkType": ["link_type"],
  "metadata.link": ["link"],
  "metadata.filePath": ["file_path"],
  "metadata.s3ID": ["s3_id"],
  "metadata.trashed": ["trashed", Boolean],
  "metadata.trashedAt": ["trashed_at"],
  "metadata.trashedWith": ["trashed_with"],
  "metadata.processingFile": ["processing_file", Boolean],
  "metadata.deleting": ["deleting"],
};
const FOLDER_FIELDS = {
  name: ["name"],
  parent: ["parent_id", parentValue],
  trashed: ["trashed", Boolean],
  trashedAt: ["trashed_at"],
  trashedWith: ["trashed_with"],
  deleting: ["deleting"],
  createdAt: ["created_at"],
  updatedAt: ["updated_at"],
};
const USER_FIELDS = {
  email: ["email"],
  password: ["password"],
  privateKey: ["private_key"],
  publicKey: ["public_key"],
  emailVerified: ["email_verified"],
  emailToken: ["email_token"],
  passwordResetToken: ["password_reset_token"],
  passwordLastModified: ["password_last_modified"],
  tokensValidAfter: ["tokens_valid_after"],
};

/** Columns and values for { "dotted.field": value }; undefined unsets. */
const assignments = (set, fields) =>
  Object.entries(set).map(([key, value]) => {
    const field = fields[key];
    if (!field) throw new Error(`db helper: unknown field ${key}`);
    const [column, convert = (v) => v] = field;
    return [column, value === undefined || value === null ? (column === "trashed" ? false : null) : convert(value)];
  });

const update = async (table, fields, id, set) => {
  const pairs = assignments(set, fields);
  const sql = `UPDATE ${table} SET ${pairs.map(([c], i) => `${c} = $${i + 2}`).join(", ")} WHERE id = $1`;
  const result = await getPool().query(sql, [String(id), ...pairs.map(([, v]) => v)]);
  return result.rowCount;
};

/** Sets fields of a file; parentList is derived, so it is not accepted. */
const updateFile = (id, set) => update("files", FILE_FIELDS, id, set);
const updateFolder = (id, set) => update("folders", FOLDER_FIELDS, id, set);
const updateUser = async (email, set) => {
  const row = (await query("SELECT id FROM users WHERE email = $1", [email]))[0];
  if (!row) throw new Error(`db helper: no user ${email}`);
  return update("users", USER_FIELDS, row.id, set);
};

const flatten = (doc, prefix = "") => {
  const out = {};
  for (const [key, value] of Object.entries(doc)) {
    if (key === "metadata" && !prefix) Object.assign(out, flatten(value, "metadata."));
    else out[prefix + key] = value;
  }
  return out;
};

const insert = async (table, columns) => {
  const entries = columns.filter(([, v]) => v !== undefined);
  await query(
    `INSERT INTO ${table} (${entries.map(([c]) => c).join(", ")})
     VALUES (${entries.map((_, i) => `$${i + 1}`).join(", ")})`,
    entries.map(([, v]) => v)
  );
};

/**
 * Inserts a file given as a 4.x document. parentList is ignored (it is
 * derived from parent).
 */
const insertFile = async (doc) => {
  const id = String(doc._id || newId());
  const set = flatten(doc);
  delete set._id;
  delete set["metadata.parentList"];
  const owner = set["metadata.owner"];
  delete set["metadata.owner"];
  set.uploadDate = set.uploadDate || new Date();
  set["metadata.size"] = set["metadata.size"] ?? set.length;
  set["metadata.IV"] = set["metadata.IV"] ?? Buffer.alloc(16);
  set["metadata.parent"] = set["metadata.parent"] ?? "/";
  await insert("files", [["id", id], ["owner_id", String(owner)], ...assignments(set, FILE_FIELDS)]);
  return file(id);
};

const insertFolder = async (doc) => {
  const id = String(doc._id || newId());
  const set = { ...doc };
  delete set._id;
  delete set.parentList;
  const owner = set.owner;
  delete set.owner;
  set.createdAt = set.createdAt || new Date();
  set.updatedAt = set.updatedAt || set.createdAt;
  set.parent = set.parent ?? "/";
  await insert("folders", [["id", id], ["owner_id", String(owner)], ...assignments(set, FOLDER_FIELDS)]);
  return folder(id);
};

const insertThumbnail = async (doc) => {
  const id = String(doc._id || newId());
  const now = new Date();
  await insert("thumbnails", [
    ["id", id],
    ["owner_id", String(doc.owner)],
    ["name", doc.name],
    ["path", doc.path],
    ["s3_id", doc.s3ID],
    ["iv", ivValue(doc.IV)],
    ["created_at", doc.createdAt || now],
    ["updated_at", doc.updatedAt || now],
  ]);
  return thumbnail(id);
};

/** Adds a refresh-token entry ({ token, uuid, time, sid? }) to a user. */
const addRefreshToken = async (email, { token, uuid, time, sid = null }) =>
  query(
    `INSERT INTO refresh_tokens (user_id, token, uuid, time, sid)
     SELECT id, $2, $3, $4, $5 FROM users WHERE email = $1`,
    [email, token, uuid, time, sid]
  );

/** Removes the refresh-token entries of one session of a user. */
const removeRefreshTokens = async (email, sid) =>
  query(
    "DELETE FROM refresh_tokens WHERE sid = $2 AND user_id = (SELECT id FROM users WHERE email = $1)",
    [email, sid]
  );

const deleteThumbnail = async (id) =>
  (await getPool().query("DELETE FROM thumbnails WHERE id = $1", [String(id)])).rowCount;

const deleteAllFiles = () => query("DELETE FROM files");
const deleteAllFolders = () => query("DELETE FROM folders");
const deleteAllUsers = async () => {
  await query("DELETE FROM files");
  await query("DELETE FROM thumbnails");
  await query("DELETE FROM folders");
  await query("DELETE FROM users");
};

module.exports = {
  query,
  newId,
  folderChain,
  file,
  findFile,
  findFiles,
  countFiles,
  folder,
  findFolder,
  findFolders,
  countFolders,
  user,
  userById,
  anyUser,
  thumbnail,
  anyThumbnail,
  countThumbnails,
  updateFile,
  updateFolder,
  updateUser,
  insertFile,
  insertFolder,
  insertThumbnail,
  addRefreshToken,
  removeRefreshTokens,
  deleteThumbnail,
  deleteAllFiles,
  deleteAllFolders,
  deleteAllUsers,
};
