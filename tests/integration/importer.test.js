/**
 * The one-time import of a myDrive 4.x MongoDB database (backend/import):
 * - documents in every shape 4.x left behind (ObjectId vs string ids in
 *   parentList and parents, items trashed by 4.0.x without trashedAt,
 *   sessions without sid or uuid, thumbnailID "", numbers stored as
 *   strings, fields missing vs null) arrive with their meaning intact,
 * - what cannot be imported stops the import with nothing written, unless
 *   it is told to leave those records out,
 * - parents that do not exist and folder cycles are repaired and reported,
 * - a second import into the same database is refused and changes nothing,
 * - a dry run writes nothing,
 * - verification finds every difference between source and target,
 * - the server works on imported data (login, listings, trash, restore).
 *
 * The documents are built with the BSON types the MongoDB driver returns.
 * stored-data-compat.test.js imports a real 4.0.2 dump the same way.
 */
const crypto = require("crypto");
const path = require("path");
const { spawnSync } = require("child_process");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const { ObjectId, Binary, Long, Int32, Double } = require("mongodb").BSON;
const harness = require("../utils/harness");

const { importDocuments, verifyImport, verifyExitCode, documentSource, targetRowCount } =
  harness.distRequire("import/importer");
const { migrate } = harness.distRequire("db/postgres/migrate");
// Loads the server's type parsing (bigint columns as numbers) for the
// pools made here too.
harness.distRequire("db/postgres/pool");
const { databaseUrl, adminQuery } = global.__MYDRIVE_TEST_DB__;

const pools = [];
const databases = [];
afterAll(async () => {
  for (const pool of pools) await pool.end();
  for (const name of databases) await adminQuery(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
});

/** A new, migrated, empty database. */
const freshTarget = async () => {
  const name = `mydrive_import_${crypto.randomBytes(5).toString("hex")}`;
  await adminQuery(`CREATE DATABASE ${name}`);
  databases.push(name);
  const pool = new Pool({ connectionString: databaseUrl(name), max: 3 });
  pool.on("error", () => {});
  pools.push(pool);
  await migrate(pool, undefined, () => {});
  return pool;
};

const oid = () => new ObjectId();
const iv = () => new Binary(crypto.randomBytes(16));
const PASSWORD = "legacy-password-1";
const HASH = bcrypt.hashSync(PASSWORD, 8);

/**
 * A 4.x database with one user and the document shapes found in real
 * installations. Returns the documents and the ids to check.
 */
const legacyDump = () => {
  const user = oid();
  const owner = user.toHexString();
  const other = oid();
  const ids = {
    user,
    other,
    docs: oid(), // root folder, parent "/"
    year: oid(), // below docs; parentList holds an ObjectId (legacy)
    deep: oid(), // below year, parent given only by parentList
    binned: oid(), // trashed by 4.0.x: trashed, no trashedAt, moved to "/"
    binnedChild: oid(), // trashed with it, no trashedAt
    stray: oid(), // parent folder does not exist
    loopA: oid(), // loopA and loopB are each other's parent
    loopB: oid(),
    claimed: oid(), // interrupted deletion left a claim
    foreign: oid(), // folder of the other user
    intoForeign: oid(), // claims a parent folder of the other user
    thumb: oid(),
    fHello: oid(),
    fEmptyThumb: oid(),
    fMissingThumb: oid(),
    fInYear: oid(),
    fDeep: oid(),
    fTrashedLegacy: oid(),
    fTrashedNew: oid(),
    fRestored: oid(),
    fStringNumbers: oid(),
    fNoSize: oid(),
    fStray: oid(),
    fClaimed: oid(),
    fPublic: oid(),
    fS3: oid(),
  };
  const now = new Date("2025-03-01T10:00:00.000Z");
  const folder = (id, name, parent, parentList, extra = {}) => ({
    _id: id,
    name,
    parent,
    owner,
    parentList,
    createdAt: now,
    updatedAt: now,
    __v: new Int32(0),
    ...extra,
  });
  const file = (id, filename, metadata, extra = {}) => ({
    _id: id,
    length: new Int32(48),
    uploadDate: now,
    filename,
    metadata: {
      owner,
      parent: "/",
      parentList: "/",
      hasThumbnail: false,
      isVideo: false,
      thumbnailID: "",
      size: new Int32(35),
      IV: iv(),
      filePath: `/old/storage/${crypto.randomUUID()}`,
      _id: oid(),
      ...metadata,
    },
    __v: new Int32(0),
    ...extra,
  });
  const yearID = ids.year.toHexString();
  const docsID = ids.docs.toHexString();
  const dump = {
    users: [
      {
        _id: user,
        email: "  Legacy.User@Example.COM ",
        password: HASH,
        privateKey: "ab".repeat(64),
        publicKey: "cd".repeat(16),
        tokens: [
          // 4.0.x: no sid.
          { token: "aa11", uuid: "browser-a", time: Long.fromNumber(1700000000000), _id: oid() },
          // No uuid at all.
          { token: "bb22", time: new Double(1700000000001), _id: oid() },
          { token: "cc33", uuid: "browser-c", time: Long.fromNumber(1700000000002), sid: "sid-c", rotatedAt: Long.fromNumber(1700000000003), _id: oid() },
        ],
        tempTokens: [{ token: "dd44", uuid: "browser-a", time: Long.fromNumber(1700000000004), _id: oid() }],
        emailToken: "et",
        passwordLastModified: Long.fromNumber(1690000000000),
        // createdAt/updatedAt missing (very old account).
        __v: new Int32(3),
      },
      {
        _id: other,
        email: "other@example.com",
        password: HASH,
        privateKey: "ef".repeat(64),
        publicKey: "01".repeat(16),
        tokens: [],
        tempTokens: [],
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    folders: [
      folder(ids.docs, "Documents", "/", ["/"]),
      folder(ids.year, "2024", docsID, ["/", ids.docs]),
      // No parent field; parent taken from parentList (ObjectId elements).
      folder(ids.deep, "deep", undefined, ["/", ids.docs, ids.year]),
      folder(ids.binned, "binned", "/", ["/"], { trashed: true }),
      folder(ids.binnedChild, "binned child", ids.binned.toHexString(), ["/", ids.binned.toHexString()], { trashed: true }),
      folder(ids.stray, "stray", oid().toHexString(), ["/"]),
      folder(ids.loopA, "loop A", ids.loopB.toHexString(), ["/", ids.loopB.toHexString()]),
      folder(ids.loopB, "loop B", ids.loopA.toHexString(), ["/", ids.loopA.toHexString()]),
      folder(ids.claimed, "claimed", "/", ["/"], { trashed: true, trashedAt: now, deleting: crypto.randomUUID() }),
      { ...folder(ids.foreign, "theirs", "/", ["/"]), owner: other.toHexString() },
      folder(ids.intoForeign, "into theirs", ids.foreign.toHexString(), ["/", ids.foreign.toHexString()]),
    ],
    thumbnails: [
      {
        _id: ids.thumb,
        name: "picture.png",
        owner,
        path: `/old/storage/${crypto.randomUUID()}`,
        IV: iv(),
        s3ID: "s3-thumb-key",
        createdAt: now,
        updatedAt: now,
        __v: new Int32(0),
      },
    ],
    "fs.files": [
      file(ids.fHello, "hello.txt", {}),
      file(ids.fEmptyThumb, "picture.png", { hasThumbnail: true, thumbnailID: ids.thumb.toHexString() }),
      file(ids.fMissingThumb, "lost-thumb.png", { hasThumbnail: true, thumbnailID: oid().toHexString() }),
      // Parent stored as an ObjectId.
      file(ids.fInYear, "report.txt", { parent: ids.year, parentList: `/,${docsID},${yearID}` }),
      file(ids.fDeep, "deep.txt", { parent: ids.deep.toHexString(), parentList: `/,${docsID},${yearID},${ids.deep}` }),
      file(ids.fTrashedLegacy, "binned.txt", { parent: ids.binned.toHexString(), trashed: true }),
      file(ids.fTrashedNew, "new-trash.txt", { trashed: true, trashedAt: now, trashedWith: undefined }),
      file(ids.fRestored, "restored.txt", { trashed: null }),
      // size and length as numbers in strings, chunkSize from GridFS days.
      file(ids.fStringNumbers, "strings.bin", { size: "10000" }, { length: "10016", chunkSize: new Int32(261120) }),
      file(ids.fNoSize, "no-size.bin", { size: undefined }),
      file(ids.fStray, "stray.txt", { parent: oid().toHexString() }),
      file(ids.fClaimed, "claimed.txt", { trashed: true, trashedAt: now, deleting: crypto.randomUUID() }),
      file(ids.fPublic, "shared.txt", { linkType: "public", link: "jwt-token" }),
      file(ids.fS3, "in-s3.txt", { filePath: undefined, s3ID: "s3-object-key", processingFile: null }),
    ],
  };
  // Remove undefined fields, as stored documents do not have them.
  for (const docs of Object.values(dump)) {
    for (const doc of docs) {
      for (const target of [doc, doc.metadata || {}]) {
        for (const key of Object.keys(target)) if (target[key] === undefined) delete target[key];
      }
    }
  }
  return { dump, ids };
};

/** Records 4.x could hold that cannot be imported. */
const invalidDocs = (ids) => [
  ["fs.files", { _id: oid(), filename: "gridfs.bin", length: 5, uploadDate: new Date(), metadata: { owner: ids.user.toHexString(), parent: "/", parentList: "/", hasThumbnail: false, isVideo: false, size: 5, IV: iv() } }],
  ["fs.files", { _id: oid(), filename: "no-iv.bin", length: 5, uploadDate: new Date(), metadata: { owner: ids.user.toHexString(), parent: "/", parentList: "/", hasThumbnail: false, isVideo: false, size: 5, filePath: "/x" } }],
  ["fs.files", { _id: oid(), filename: "nobody.bin", length: 5, uploadDate: new Date(), metadata: { owner: oid().toHexString(), parent: "/", parentList: "/", hasThumbnail: false, isVideo: false, size: 5, IV: iv(), filePath: "/y" } }],
  ["folders", { _id: oid(), name: "", parent: "/", owner: ids.user.toHexString(), parentList: ["/"] }],
  ["users", { _id: oid(), email: "OTHER@example.com", password: HASH, tokens: [], tempTokens: [] }],
];

const rowsOf = async (pool, table) => (await pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
const byID = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
const hex = (id) => id.toHexString();

describe("importing 4.x documents", () => {
  let pool;
  let ids;
  let dump;
  let result;

  beforeAll(async () => {
    pool = await freshTarget();
    ({ dump, ids } = legacyDump());
    result = await importDocuments(pool, documentSource(dump, "legacy"));
  });

  test("everything is imported, in one go", () => {
    expect(result.committed).toBe(true);
    expect(result.report.errors).toEqual([]);
    expect(result.imported).toEqual({
      users: 2,
      refreshTokens: 3,
      videoTokens: 1,
      folders: dump.folders.length,
      thumbnails: 1,
      files: dump["fs.files"].length,
    });
    expect(result.source).toEqual({ users: 2, folders: dump.folders.length, thumbnails: 1, "fs.files": dump["fs.files"].length });
  });

  test("users keep id, password hash, wrapped key and sessions; email is normalised", async () => {
    const users = byID(await rowsOf(pool, "users"));
    const u = users[hex(ids.user)];
    expect(u.email).toBe("legacy.user@example.com");
    expect(u.password).toBe(HASH);
    expect(u.private_key).toBe("ab".repeat(64));
    expect(u.public_key).toBe("cd".repeat(16));
    expect(u.email_token).toBe("et");
    expect(u.email_verified).toBeNull();
    expect(Number(u.password_last_modified)).toBe(1690000000000);
    expect(u.tokens_valid_after).toBeNull();
    // No createdAt: the id's timestamp.
    expect(u.created_at.getTime()).toBe(ids.user.getTimestamp().getTime());
    expect(users[hex(ids.other)].email_verified).toBe(true);

    const tokens = await pool.query("SELECT token, uuid, time, sid, rotated_at FROM refresh_tokens WHERE user_id = $1 ORDER BY id", [hex(ids.user)]);
    expect(tokens.rows).toEqual([
      { token: "aa11", uuid: "browser-a", time: 1700000000000, sid: null, rotated_at: null },
      { token: "bb22", uuid: "unknown", time: 1700000000001, sid: null, rotated_at: null },
      { token: "cc33", uuid: "browser-c", time: 1700000000002, sid: "sid-c", rotated_at: 1700000000003 },
    ]);
    const video = await pool.query("SELECT token, uuid, time, sid FROM video_tokens");
    expect(video.rows).toEqual([{ token: "dd44", uuid: "browser-a", time: 1700000000004, sid: null }]);
    expect(result.report.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ collection: "users", id: hex(ids.user), message: expect.stringContaining("stored as") }),
      ])
    );
  });

  test("folders: parents from string, ObjectId or parentList; broken parents and cycles go to the root", async () => {
    const folders = byID(await rowsOf(pool, "folders"));
    const parent = (id) => folders[hex(id)].parent_id;
    expect(parent(ids.docs)).toBeNull();
    expect(parent(ids.year)).toBe(hex(ids.docs));
    expect(parent(ids.deep)).toBe(hex(ids.year));
    expect(parent(ids.binnedChild)).toBe(hex(ids.binned));
    expect(parent(ids.stray)).toBeNull();
    expect(parent(ids.intoForeign)).toBeNull();
    // One of the two folders of the cycle is cut loose; the other stays in it.
    expect([parent(ids.loopA), parent(ids.loopB)].filter((p) => p === null)).toHaveLength(1);
    const warned = (id) => result.report.warnings.filter((w) => w.id === hex(id)).map((w) => w.message);
    expect(warned(ids.stray).join()).toMatch(/does not exist: moved to the root/);
    expect(warned(ids.intoForeign).join()).toMatch(/does not exist: moved to the root/);
    expect([...warned(ids.loopA), ...warned(ids.loopB)].join()).toMatch(/cycle/);
  });

  test("trash state: 4.0.x items keep no trashedAt, claims are cleared", async () => {
    const folders = byID(await rowsOf(pool, "folders"));
    expect(folders[hex(ids.binned)]).toMatchObject({ trashed: true, trashed_at: null, trashed_with: null });
    expect(folders[hex(ids.binnedChild)]).toMatchObject({ trashed: true, trashed_at: null });
    expect(folders[hex(ids.claimed)]).toMatchObject({ trashed: true, deleting: null });
    expect(folders[hex(ids.docs)]).toMatchObject({ trashed: false, trashed_at: null, deleting: null });
    const files = byID(await rowsOf(pool, "files"));
    expect(files[hex(ids.fTrashedLegacy)]).toMatchObject({ trashed: true, trashed_at: null });
    expect(files[hex(ids.fTrashedNew)].trashed).toBe(true);
    expect(files[hex(ids.fTrashedNew)].trashed_at).toEqual(new Date("2025-03-01T10:00:00.000Z"));
    expect(files[hex(ids.fRestored)].trashed).toBe(false);
    expect(files[hex(ids.fHello)].trashed).toBe(false);
    expect(files[hex(ids.fClaimed)]).toMatchObject({ trashed: true, deleting: null });
  });

  test("files keep IV, storage location, sizes and links byte for byte", async () => {
    const files = byID(await rowsOf(pool, "files"));
    const source = Object.fromEntries(dump["fs.files"].map((d) => [hex(d._id), d]));
    for (const [id, row] of Object.entries(files)) {
      const doc = source[id];
      expect(row.iv.equals(Buffer.from(doc.metadata.IV.buffer))).toBe(true);
      expect(row.file_path).toBe(doc.metadata.filePath ?? null);
      expect(row.s3_id).toBe(doc.metadata.s3ID ?? null);
      expect(row.filename).toBe(doc.filename);
      expect(row.upload_date).toEqual(doc.uploadDate);
      expect(row.owner_id).toBe(hex(ids.user));
    }
    expect(files[hex(ids.fInYear)].parent_id).toBe(hex(ids.year));
    expect(files[hex(ids.fDeep)].parent_id).toBe(hex(ids.deep));
    expect(files[hex(ids.fStray)].parent_id).toBeNull();
    expect(files[hex(ids.fStringNumbers)]).toMatchObject({ size: 10000, length: 10016, chunk_size: 261120 });
    expect(files[hex(ids.fNoSize)].size).toBe(48);
    expect(files[hex(ids.fEmptyThumb)]).toMatchObject({ has_thumbnail: true, thumbnail_id: hex(ids.thumb) });
    expect(files[hex(ids.fMissingThumb)]).toMatchObject({ has_thumbnail: true, thumbnail_id: null });
    expect(files[hex(ids.fHello)].thumbnail_id).toBeNull();
    expect(files[hex(ids.fPublic)]).toMatchObject({ link_type: "public", link: "jwt-token" });
    expect(files[hex(ids.fS3)]).toMatchObject({ s3_id: "s3-object-key", file_path: null, processing_file: false });
    const thumbs = await rowsOf(pool, "thumbnails");
    expect(thumbs).toHaveLength(1);
    expect(thumbs[0]).toMatchObject({ id: hex(ids.thumb), s3_id: "s3-thumb-key", path: dump.thumbnails[0].path });
    expect(thumbs[0].iv.equals(Buffer.from(dump.thumbnails[0].IV.buffer))).toBe(true);
  });

  test("verification finds no difference", async () => {
    const verified = await verifyImport(pool, documentSource(dump));
    expect(verified.mismatches).toEqual([]);
    expect(verified.ok).toBe(true);
    expect(verified.target).toEqual(verified.expected);
  });

  test("a second import into the same database is refused and changes nothing", async () => {
    const before = await targetRowCount(pool);
    const snapshot = await rowsOf(pool, "files");
    await expect(importDocuments(pool, documentSource(dump))).rejects.toThrow(/already holds data/);
    await expect(importDocuments(pool, documentSource(legacyDump().dump))).rejects.toThrow(/already holds data/);
    expect(await targetRowCount(pool)).toBe(before);
    expect(await rowsOf(pool, "files")).toEqual(snapshot);
  });

  test("verification reports changed, missing and extra rows", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE files SET filename = 'renamed.txt' WHERE id = $1", [hex(ids.fHello)]);
      await client.query("DELETE FROM files WHERE id = $1", [hex(ids.fPublic)]);
      await client.query("INSERT INTO refresh_tokens (user_id, token, uuid, time) VALUES ($1, 'new', 'x', 1)", [hex(ids.user)]);
      const verified = await verifyImport({ query: (...args) => client.query(...args) }, documentSource(dump));
      expect(verified.ok).toBe(false);
      expect(verified.mismatches).toEqual(
        expect.arrayContaining([
          `files ${hex(ids.fHello)}: filename is "renamed.txt", expected "hello.txt"`,
          `files ${hex(ids.fPublic)}: missing in PostgreSQL`,
          `refresh_tokens: 1 entry of user ${hex(ids.user)} not in the source`,
        ])
      );
      expect(verified.mismatchCount).toBe(3);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describe("records that cannot be imported", () => {
  test("stop the import with nothing written, and are listed", async () => {
    const pool = await freshTarget();
    const { dump, ids } = legacyDump();
    for (const [collection, doc] of invalidDocs(ids)) dump[collection].push(doc);
    let error;
    try {
      await importDocuments(pool, documentSource(dump));
    } catch (e) {
      error = e;
    }
    expect(error && error.name).toBe("InvalidRecordsError");
    const messages = error.result.report.errors.map((e) => e.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/GridFS/),
        expect.stringMatching(/no IV/),
        expect.stringMatching(/is not an imported user/),
        expect.stringMatching(/name is not 1 to 255/),
        expect.stringMatching(/email other@example.com is also used/),
      ])
    );
    expect(messages).toHaveLength(5);
    expect(await targetRowCount(pool)).toBe(0);
  });

  test("with skipInvalid, everything else is imported", async () => {
    const pool = await freshTarget();
    const { dump, ids } = legacyDump();
    for (const [collection, doc] of invalidDocs(ids)) dump[collection].push(doc);
    const result = await importDocuments(pool, documentSource(dump), { skipInvalid: true });
    expect(result.committed).toBe(true);
    expect(result.report.errors).toHaveLength(5);
    expect(result.imported.files).toBe(dump["fs.files"].length - 3);
    expect(result.imported.folders).toBe(dump.folders.length - 1);
    expect(result.imported.users).toBe(2);
    const verified = await verifyImport(pool, documentSource(dump));
    expect(verified.ok).toBe(true);
    // ... but the target does not hold all of the source: --verify says so
    // with its own exit code.
    expect(verified.skipped).toBe(5);
    expect(verifyExitCode(verified)).toBe(3);
  });
});

test("--verify exit codes: 0 identical, 1 differences, 3 records left out", () => {
  expect(verifyExitCode({ ok: true, skipped: 0 })).toBe(0);
  expect(verifyExitCode({ ok: false, skipped: 0 })).toBe(1);
  expect(verifyExitCode({ ok: false, skipped: 2 })).toBe(1);
  expect(verifyExitCode({ ok: true, skipped: 2 })).toBe(3);
});

test("a failure to update the statistics after the commit is a warning, not a failed import", async () => {
  const pool = await freshTarget();
  // A pool whose connections fail ANALYZE (the import's own statements run
  // normally).
  const failingAnalyze = {
    connect: async () => {
      const client = await pool.connect();
      const original = client.query;
      client.query = function (text, ...rest) {
        if (typeof text === "string" && text.startsWith("ANALYZE")) {
          return Promise.reject(new Error("statistics unavailable"));
        }
        return original.call(this, text, ...rest);
      };
      const release = client.release;
      client.release = function (...args) {
        client.query = original;
        client.release = release;
        return release.apply(this, args);
      };
      return client;
    },
    query: (...args) => pool.query(...args),
  };
  const { dump } = legacyDump();
  const result = await importDocuments(failingAnalyze, documentSource(dump));
  expect(result.committed).toBe(true);
  expect(result.warnings).toEqual([expect.stringContaining("statistics unavailable")]);
  expect((await verifyImport(pool, documentSource(dump))).ok).toBe(true);
});

test("a dry run reports what would be imported and writes nothing", async () => {
  const pool = await freshTarget();
  const { dump } = legacyDump();
  const dry = await importDocuments(pool, documentSource(dump), { dryRun: true });
  expect(dry.committed).toBe(false);
  expect(await targetRowCount(pool)).toBe(0);
  const real = await importDocuments(pool, documentSource(dump));
  expect(dry.imported).toEqual(real.imported);
  expect(dry.report.warnings).toEqual(real.report.warnings);
});

test("GridFS chunk collections are counted and reported", async () => {
  const { dump } = legacyDump();
  dump["fs.chunks"] = [{ _id: oid() }, { _id: oid() }];
  const pool = await freshTarget();
  const result = await importDocuments(pool, documentSource(dump), { dryRun: true });
  expect(result.gridfsChunks).toBe(2);
});

describe("the server on imported data", () => {
  let ctx;
  let ids;
  let cookie;

  beforeAll(async () => {
    ctx = await harness.startApp();
    const { getPool } = harness.distRequire("db/postgres/pool");
    let dump;
    ({ dump, ids } = legacyDump());
    // A real wrapped data key, so the server can open the account.
    const { wrapDataKey } = harness.distRequire("utils/userKeyWrap");
    Object.assign(dump.users[0], wrapDataKey(HASH, crypto.randomBytes(32), ctx.env.key));
    await importDocuments(getPool(), documentSource(dump));
    const login = await harness.login({ email: "legacy.user@example.com", password: PASSWORD });
    expect(login.res.status).toBe(200);
    expect(login.res.body.user._id).toBe(hex(ids.user));
    cookie = login.cookie;
  });

  const get = (url) => harness.request().get(url).set("Cookie", cookie);

  test("listings show the imported tree with parentLists derived from it", async () => {
    const root = await get("/folder-service/list?parent=/");
    expect(root.status).toBe(200);
    expect(root.body.map((f) => f.name).sort()).toEqual(
      expect.arrayContaining(["Documents", "into theirs", "stray"])
    );
    const deep = await get(`/folder-service/info/${hex(ids.deep)}`);
    expect(deep.body.parentList).toEqual(["/", hex(ids.docs), hex(ids.year)]);
    const files = await get(`/file-service/list?parent=${hex(ids.deep)}`);
    expect(files.body.map((f) => f.filename)).toEqual(["deep.txt"]);
    expect(files.body[0].metadata.parentList).toBe(`/,${hex(ids.docs)},${hex(ids.year)},${hex(ids.deep)}`);
  });

  test("4.0.x trash is listed at the top of the trash and can be restored", async () => {
    const trash = await get("/folder-service/list?parent=/&trashMode=true");
    expect(trash.body.map((f) => f.name).sort()).toEqual(["binned", "claimed"]);
    const restored = await harness
      .request()
      .patch("/folder-service/restore")
      .set("Cookie", cookie)
      .send({ id: hex(ids.binned) });
    expect(restored.status).toBe(200);
    const inside = await get(`/file-service/list?parent=${hex(ids.binned)}`);
    expect(inside.body.map((f) => f.filename)).toEqual(["binned.txt"]);
    const child = await get(`/folder-service/list?parent=${hex(ids.binned)}`);
    expect(child.body.map((f) => f.name)).toEqual(["binned child"]);
  });

  test("an item whose deletion was interrupted can be deleted again", async () => {
    const res = await harness.request().delete("/file-service/remove").set("Cookie", cookie).send({ id: hex(ids.fClaimed) });
    expect(res.status).toBe(200);
    expect(await harness.db.file(hex(ids.fClaimed))).toBeNull();
  });
});

describe("the command", () => {
  const CLI = path.join(__dirname, "..", "..", "dist-backend", "import", "import-from-mongo.js");
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      timeout: 30000,
      // MONGODB_URL set (empty) so that no local env file provides one.
      env: { PATH: process.env.PATH, NODE_ENV: "test", MONGODB_URL: "", ...env },
    });

  test("explains its usage when called wrongly", () => {
    const unknown = run(["--frobnicate"]);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain("unknown option --frobnicate");
    expect(unknown.stderr).toContain("usage: import-from-mongo");
    const both = run(["--mongo-url", "mongodb://127.0.0.1:1/x", "--dry-run", "--verify"]);
    expect(both.status).toBe(2);
    const none = run([]);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain("No MongoDB URL");
  });

  test("fails clearly when MongoDB cannot be reached, without printing credentials", () => {
    const res = run([
      "--mongo-url",
      "mongodb://someone:secret-pw@127.0.0.1:1/mydrive?serverSelectionTimeoutMS=500",
      "--dry-run",
    ]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Import failed");
    expect(res.stdout + res.stderr).not.toContain("secret-pw");
  }, 30000);
});
