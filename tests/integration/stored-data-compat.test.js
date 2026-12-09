/**
 * Stored-data compatibility: data written by myDrive 4.0.2 must keep working.
 *
 * tests/fixtures/stored-data-v4/data holds a database dump and encrypted
 * storage blobs written by the 4.0.2 backend (see generate.js there), with
 * the test-only secrets in secrets.json. These tests load the dump into a
 * fresh PostgreSQL database through the 4.x importer (the code path of
 * `npm run import:mongo`, backend/import), copy the blobs into a fresh
 * storage directory, and use them through the real app.
 *
 * If a test here fails after a change, the change breaks existing
 * installations' data or sessions. Fix the change; never regenerate the
 * fixtures to make these tests pass.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const AdmZip = require("adm-zip");
const { EJSON } = require("mongodb").BSON;
const harness = require("../utils/harness");
const { userDataKey, decryptBlob, storedTokenFor } = require("../utils/crypto-reference");

const FIXTURE_DIR = path.join(__dirname, "..", "fixtures", "stored-data-v4");
const DATA_DIR = path.join(FIXTURE_DIR, "data");
const secrets = require(path.join(FIXTURE_DIR, "secrets.json"));
const manifest = require(path.join(DATA_DIR, "manifest.json"));

// The fixtures only open with the secrets they were written with.
Object.assign(process.env, {
  KEY: secrets.KEY,
  PASSWORD_ACCESS: secrets.PASSWORD_ACCESS,
  PASSWORD_REFRESH: secrets.PASSWORD_REFRESH,
  PASSWORD_COOKIE: secrets.PASSWORD_COOKIE,
});

const { request, getBinary } = harness;
let ctx;

const plaintextOf = (fileKey) =>
  fs.readFileSync(path.join(DATA_DIR, manifest.files[fileKey].plaintext));

const readDump = () =>
  EJSON.parse(fs.readFileSync(path.join(DATA_DIR, "database.json"), "utf8"), {
    relaxed: false,
  });

let lastImport;
const loadFixtures = async () => {
  const { importDocuments, documentSource } = harness.distRequire("import/importer");
  const { getPool } = harness.distRequire("db/postgres/pool");
  await ctx.db.query("TRUNCATE users, refresh_tokens, video_tokens, folders, thumbnails, files");
  lastImport = await importDocuments(getPool(), documentSource(readDump(), "database.json"));
  for (const name of fs.readdirSync(ctx.storageDir)) {
    fs.rmSync(path.join(ctx.storageDir, name));
  }
  for (const name of fs.readdirSync(path.join(DATA_DIR, "storage"))) {
    fs.copyFileSync(path.join(DATA_DIR, "storage", name), path.join(ctx.storageDir, name));
  }
};

const loginFixtureUser = async (password = manifest.user.password) => {
  const res = await request()
    .post("/user-service/login")
    .set("uuid", manifest.user.uuid)
    .send({ email: manifest.user.email, password });
  expect(res.status).toBe(200);
  return harness.cookieHeader(res);
};

beforeAll(async () => {
  ctx = await harness.startApp();
});

beforeEach(async () => {
  await loadFixtures();
});

describe("fixture integrity", () => {
  test("plaintexts match the manifest checksums", () => {
    for (const [key, file] of Object.entries(manifest.files)) {
      const sha = crypto.createHash("sha256").update(plaintextOf(key)).digest("hex");
      expect({ key, sha }).toEqual({ key, sha: file.sha256 });
    }
    const thumb = fs.readFileSync(path.join(DATA_DIR, manifest.thumbnail.plaintext));
    expect(crypto.createHash("sha256").update(thumb).digest("hex")).toBe(manifest.thumbnail.sha256);
  });

  test("collections are the ones the backend uses, with the expected document counts", async () => {
    // The dump's collections, imported into the tables that replace them.
    const dump = readDump();
    expect(Object.keys(dump).sort()).toEqual(["folders", "fs.files", "thumbnails", "users"]);
    expect(await ctx.db.query("SELECT 1 FROM users")).toHaveLength(1);
    expect(await ctx.db.countFiles({})).toBe(Object.keys(manifest.files).length);
    expect(await ctx.db.countFolders({})).toBe(2);
    expect(await ctx.db.countThumbnails()).toBe(1);
  });

  test("the import keeps every id and has nothing to repair or leave out", async () => {
    expect(lastImport.committed).toBe(true);
    expect(lastImport.report.warnings).toEqual([]);
    expect(lastImport.report.errors).toEqual([]);
    const dump = readDump();
    const ids = (docs) => docs.map((d) => d._id.toHexString()).sort();
    expect((await ctx.db.query("SELECT id FROM users ORDER BY id")).map((r) => r.id)).toEqual(ids(dump.users));
    expect((await ctx.db.findFiles({})).map((f) => f._id).sort()).toEqual(ids(dump["fs.files"]));
    expect((await ctx.db.findFolders({})).map((f) => f._id).sort()).toEqual(ids(dump.folders));
    expect([(await ctx.db.anyThumbnail())._id]).toEqual(ids(dump.thumbnails));
    for (const file of Object.values(manifest.files)) {
      expect((await ctx.db.file(file.id)).filename).toBe(file.filename);
    }
    const { verifyImport, documentSource } = harness.distRequire("import/importer");
    const { getPool } = harness.distRequire("db/postgres/pool");
    const verified = await verifyImport(getPool(), documentSource(dump));
    expect(verified.mismatches).toEqual([]);
    expect(verified.ok).toBe(true);
  });
});

describe("stored format matches the reference description (no app code involved)", () => {
  test("every stored blob decrypts to its plaintext with the user's wrapped key", async () => {
    const userDoc = await ctx.db.user(manifest.user.email);
    const key = userDataKey(userDoc, secrets.KEY);
    expect(key.length).toBe(32);
    for (const [fileKey, file] of Object.entries(manifest.files)) {
      const doc = await ctx.db.file(file.id);
      const blob = fs.readFileSync(harness.storedPathFor(doc));
      expect({ fileKey, ok: decryptBlob(blob, key, doc.metadata.IV).equals(plaintextOf(fileKey)) }).toEqual({ fileKey, ok: true });
    }
    const thumbDoc = await ctx.db.anyThumbnail();
    const thumbBlob = fs.readFileSync(path.join(ctx.storageDir, path.basename(thumbDoc.path)));
    expect(
      decryptBlob(thumbBlob, key, thumbDoc.IV).equals(fs.readFileSync(path.join(DATA_DIR, manifest.thumbnail.plaintext)))
    ).toBe(true);
  });

  test("the stored session token is the encrypted refresh JWT", async () => {
    const userDoc = await ctx.db.user(manifest.user.email);
    const key = userDataKey(userDoc, secrets.KEY);
    expect(userDoc.tokens.map((t) => t.token)).toContain(storedTokenFor(manifest.session.refreshToken, key));
    expect(userDoc.tokens[0].uuid).toBe(manifest.session.uuid);
  });
});

describe("the current app opens the stored data", () => {
  test("the user logs in with the stored password hash", async () => {
    const res = await request()
      .post("/user-service/login")
      .set("uuid", manifest.user.uuid)
      .send({ email: manifest.user.email, password: manifest.user.password });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(manifest.user.email);
    expect(res.body.user._id).toBe((await ctx.db.anyUser())._id.toString());
    const wrong = await request()
      .post("/user-service/login")
      .send({ email: manifest.user.email, password: "not-the-password" });
    expect(wrong.status).toBe(401);
  });

  test("every file downloads and decrypts to its known plaintext", async () => {
    const cookie = await loginFixtureUser();
    for (const [fileKey, file] of Object.entries(manifest.files)) {
      const res = await getBinary(`/file-service/download/${file.id}`, cookie);
      expect({ fileKey, status: res.status }).toEqual({ fileKey, status: 200 });
      expect({ fileKey, equal: res.body.equals(plaintextOf(fileKey)) }).toEqual({ fileKey, equal: true });
      expect(res.headers["content-length"]).toBe(String(file.size));
    }
  });

  test("listings show the stored files and folders where they were", async () => {
    const cookie = await loginFixtureUser();
    const root = await request().get("/file-service/list?parent=/").set("Cookie", cookie);
    expect(root.status).toBe(200);
    const rootNames = root.body.map((f) => f.filename).sort();
    const expectedRoot = Object.values(manifest.files)
      .filter((f) => f.parent === "/")
      .map((f) => f.filename)
      .sort();
    expect(rootNames).toEqual(expectedRoot);

    const folders = await request().get("/folder-service/list?parent=/").set("Cookie", cookie);
    expect(folders.body.map((f) => f.name)).toEqual(["Documents"]);

    const year = await request().get(`/file-service/list?parent=${manifest.folders.year.id}`).set("Cookie", cookie);
    expect(year.body.map((f) => f.filename)).toEqual(["report.txt"]);

    const info = await request().get(`/folder-service/info/${manifest.folders.year.id}`).set("Cookie", cookie);
    expect(info.status).toBe(200);
    expect(info.body.name).toBe("2024");
  });

  test("the stored thumbnail is served, and full-thumbnail serves the image", async () => {
    const cookie = await loginFixtureUser();
    const thumb = await getBinary(`/file-service/thumbnail/${manifest.thumbnail.thumbnailID}`, cookie);
    expect(thumb.status).toBe(200);
    expect(thumb.body.equals(fs.readFileSync(path.join(DATA_DIR, manifest.thumbnail.plaintext)))).toBe(true);
    const full = await getBinary(`/file-service/full-thumbnail/${manifest.files.picture.id}`, cookie);
    expect(full.status).toBe(200);
    expect(full.body.equals(plaintextOf("picture"))).toBe(true);
  });

  test("ranged video streaming decrypts stored data", async () => {
    const cookie = await loginFixtureUser();
    const tokenRes = await request()
      .get("/file-service/download/access-token-stream-video")
      .set("Cookie", cookie)
      .set("uuid", manifest.user.uuid);
    expect(tokenRes.status).toBe(200);
    const videoCookie = harness.cookieHeader(tokenRes);
    const clip = plaintextOf("clip");
    for (const [start, end] of [
      [0, 1],
      [0, clip.length - 1],
      [4096, clip.length - 1],
      [5003, clip.length - 1],
    ]) {
      const res = await getBinary(`/file-service/stream-video/${manifest.files.clip.id}`, videoCookie)
        .set("Range", `bytes=${start}-${end}`)
        .set("uuid", manifest.user.uuid);
      expect(res.status).toBe(206);
      expect(res.body.equals(clip.subarray(start, end + 1))).toBe(true);
    }
  });

  test("ZIP of a stored folder tree contains the decrypted files", async () => {
    const cookie = await loginFixtureUser();
    const res = await getBinary(
      `/folder-service/download-zip?folderIDs[]=${manifest.folders.documents.id}&fileIDs[]=${manifest.files.hello.id}`,
      cookie
    );
    expect(res.status).toBe(200);
    const zip = new AdmZip(res.body);
    const entries = Object.fromEntries(zip.getEntries().map((e) => [e.entryName, e.getData()]));
    expect(Object.keys(entries).sort()).toEqual(["Documents/2024/report.txt", "Documents/notes.md", "hello.txt"]);
    expect(entries["Documents/2024/report.txt"].equals(plaintextOf("report"))).toBe(true);
    expect(entries["Documents/notes.md"].equals(plaintextOf("notes"))).toBe(true);
    expect(entries["hello.txt"].equals(plaintextOf("hello"))).toBe(true);
  });

  test("the stored public link works while logged out", async () => {
    const id = manifest.files[manifest.publicLink.fileKey].id;
    const info = await request().get(`/file-service/public/info/${id}/${manifest.publicLink.token}`);
    expect(info.status).toBe(200);
    expect(info.body.filename).toBe("shared.txt");
    const res = await getBinary(`/file-service/public/download/${id}/${manifest.publicLink.token}`);
    expect(res.status).toBe(200);
    expect(res.body.equals(plaintextOf("shared"))).toBe(true);
  });

  test("the stored one-time link works once while logged out", async () => {
    const id = manifest.files[manifest.oneTimeLink.fileKey].id;
    const first = await getBinary(`/file-service/public/download/${id}/${manifest.oneTimeLink.token}`);
    expect(first.status).toBe(200);
    expect(first.body.equals(plaintextOf("once"))).toBe(true);
    const second = await getBinary(`/file-service/public/download/${id}/${manifest.oneTimeLink.token}`);
    expect(second.status).toBe(401);
  });

  describe("with the clock shortly after the fixtures were written", () => {
    beforeEach(() => {
      // Only Date is faked; it keeps running from this point in time.
      harness.useFakeDate(manifest.session.issuedAtMs + 60 * 1000);
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    test("the stored refresh-token session is refreshed into a working access token", async () => {
      const res = await request()
        .post("/user-service/get-token")
        .set("uuid", manifest.session.uuid)
        .set("Cookie", `refresh-token=${manifest.session.refreshToken}`);
      expect(res.status).toBe(201);
      const cookies = harness.parseSetCookies(res);
      expect(cookies["access-token"]).toBeDefined();
      expect(cookies["refresh-token"]).toBeDefined();
      const cookie = harness.cookieHeader(res);
      const me = await request().get("/user-service/user").set("Cookie", cookie);
      expect(me.status).toBe(200);
      expect(me.body.email).toBe(manifest.user.email);
      const download = await getBinary(`/file-service/download/${manifest.files.hello.id}`, cookie);
      expect(download.body.equals(plaintextOf("hello"))).toBe(true);
    });
  });

  test("a refresh token signed with another secret is rejected", async () => {
    const jwt = require("jsonwebtoken");
    const forged = jwt.sign({ _id: "x", iv: Buffer.alloc(16), time: 1 }, "wrong-secret");
    const res = await request().post("/user-service/get-token").set("Cookie", `refresh-token=${forged}`);
    expect(res.status).toBe(401);
  });
});

describe("changing stored data with the current app", () => {
  test("after a password change the stored files still decrypt", async () => {
    const cookie = await loginFixtureUser();
    const change = await request()
      .patch("/user-service/change-password")
      .set("Cookie", cookie)
      .send({ oldPassword: manifest.user.password, newPassword: "a-new-password-9" });
    expect(change.status).toBe(200);
    const newCookie = await loginFixtureUser("a-new-password-9");
    for (const [fileKey, file] of Object.entries(manifest.files)) {
      const res = await getBinary(`/file-service/download/${file.id}`, newCookie);
      expect({ fileKey, equal: res.body.equals(plaintextOf(fileKey)) }).toEqual({ fileKey, equal: true });
    }
    // The re-wrapped key is still the same data key.
    const before = EJSON.parse(fs.readFileSync(path.join(DATA_DIR, "database.json"), "utf8")).users[0];
    const after = await ctx.db.anyUser();
    expect(userDataKey(after, secrets.KEY).equals(userDataKey(before, secrets.KEY))).toBe(true);
  });

  test("deleting the stored image removes its blob and its thumbnail blob", async () => {
    const cookie = await loginFixtureUser();
    const doc = await ctx.db.file(manifest.files.picture.id);
    const thumbDoc = await ctx.db.anyThumbnail();
    const blob = harness.storedPathFor(doc);
    const thumbBlob = path.join(ctx.storageDir, path.basename(thumbDoc.path));
    expect(fs.existsSync(blob) && fs.existsSync(thumbBlob)).toBe(true);
    const res = await request().delete("/file-service/remove").set("Cookie", cookie).send({ id: manifest.files.picture.id });
    expect(res.status).toBe(200);
    expect(fs.existsSync(blob)).toBe(false);
    expect(fs.existsSync(thumbBlob)).toBe(false);
    expect(await ctx.db.countThumbnails()).toBe(0);
    expect(await ctx.db.countFiles({ _id: doc._id })).toBe(0);
  });
});
