/**
 * Regenerates the stored-data compatibility fixtures in this directory.
 *
 * NEVER REGENERATE THESE FIXTURES TO MAKE A FAILING TEST PASS.
 *
 * The fixtures are a record of what myDrive 4.0.2 wrote to MongoDB and to
 * the storage directory: password hash, wrapped encryption key, refresh-token
 * session, encrypted file and thumbnail blobs, public links. Real
 * installations hold exactly this kind of data. If a change to the backend
 * (a fix, a dependency or Node upgrade) makes tests/integration/
 * stored-data-compat.test.js fail, then that change breaks existing users'
 * data or sessions, and the change must be fixed (or given a migration that
 * is tested against these same fixtures) instead. Regenerating would only
 * hide the breakage.
 *
 * Regenerate only to ADD coverage for a new kind of stored data, keep the
 * old fixture set as it is, and write the new one to a new directory.
 *
 * Everything here is TEST DATA: the secrets in secrets.json were generated
 * for these fixtures only and protect nothing else.
 *
 * Usage (after `npm run build:backend`), from the repository root:
 *   node tests/fixtures/stored-data-v4/generate.js <output-directory>
 * The output directory must be empty or not exist.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const outputDir = process.argv[2];
if (!outputDir) {
  console.error("usage: node generate.js <empty-output-directory>");
  process.exit(2);
}
if (fs.existsSync(outputDir) && fs.readdirSync(outputDir).length) {
  console.error(`${outputDir} is not empty; refusing to overwrite fixtures`);
  process.exit(2);
}

const ROOT = path.join(__dirname, "..", "..", "..");
const secrets = require("./secrets.json");
const BACKEND_ENV_KEYS = require("../../utils/backend-env-keys");

const main = async () => {
  const { MongoMemoryServer } = require("mongodb-memory-server");
  const supertest = require("supertest");
  const sharp = require("sharp");
  const { EJSON } = require("mongodb").BSON;

  const mongo = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), "mydrive-fixture-storage-"));

  for (const key of BACKEND_ENV_KEYS) process.env[key] = "";
  Object.assign(process.env, {
    NODE_ENV: "test",
    KEY: secrets.KEY,
    PASSWORD_ACCESS: secrets.PASSWORD_ACCESS,
    PASSWORD_REFRESH: secrets.PASSWORD_REFRESH,
    PASSWORD_COOKIE: secrets.PASSWORD_COOKIE,
    MONGODB_URL: `${mongo.getUri()}mydrive`,
    DB_TYPE: "fs",
    FS_DIRECTORY: storage + path.sep,
  });

  const dist = (p) => require(path.join(ROOT, "dist-backend", p));
  await dist("key/get-key").default();
  const { server } = dist("server/server").default;
  const mongoose = require("mongoose");
  await mongoose.connection.asPromise();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const request = () => supertest(server);

  const cookieOf = (res) =>
    res.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ");
  const cookieValue = (res, name) =>
    res.headers["set-cookie"]
      .map((c) => c.split(";")[0])
      .find((c) => c.startsWith(`${name}=`))
      .slice(name.length + 1);
  const expectStatus = (res, status) => {
    if (res.status !== status) {
      throw new Error(`${res.req.method} ${res.req.path}: ${res.status} ${res.text}`);
    }
    return res;
  };

  const user = { email: "fixture.user@example.com", password: "fixture-password-1", uuid: "fixture-browser-id" };
  const created = expectStatus(
    await request().post("/user-service/create").set("uuid", user.uuid).send(user),
    201
  );
  const sessionIssuedAt = Date.now();
  const cookie = cookieOf(created);
  const refreshToken = decodeURIComponent(cookieValue(created, "refresh-token"));

  const folder = expectStatus(
    await request().post("/folder-service/create").set("Cookie", cookie).send({ name: "Documents", parent: "/" }),
    201
  ).body;
  const subFolder = expectStatus(
    await request().post("/folder-service/create").set("Cookie", cookie).send({ name: "2024", parent: folder._id }),
    201
  ).body;

  const deterministic = (length, seed) => {
    const out = Buffer.alloc(length);
    for (let off = 0, i = 0; off < length; off += 32, i++) {
      crypto.createHash("sha256").update(`${seed}:${i}`).digest().copy(out, off, 0, Math.min(32, length - off));
    }
    return out;
  };

  const picture = await sharp({
    create: { width: 320, height: 200, channels: 3, background: { r: 30, g: 90, b: 200 } },
  })
    .composite([
      {
        input: await sharp({ create: { width: 120, height: 80, channels: 3, background: { r: 250, g: 200, b: 20 } } }).png().toBuffer(),
        left: 40,
        top: 30,
      },
    ])
    .png()
    .toBuffer();

  const files = [
    { key: "hello", name: "hello.txt", data: Buffer.from("Hello from myDrive 4.0.2 fixtures!\n"), parent: "/" },
    { key: "empty", name: "empty.txt", data: Buffer.alloc(0), parent: "/" },
    { key: "block16", name: "exactly-16-bytes.bin", data: Buffer.from("0123456789abcdef"), parent: "/" },
    { key: "clip", name: "clip.mp4", data: deterministic(10000, "fixture-clip"), parent: "/" },
    { key: "picture", name: "picture.png", data: picture, parent: "/" },
    { key: "report", name: "report.txt", data: Buffer.from("Quarterly report, nested two folders deep.\n"), parent: subFolder._id },
    { key: "notes", name: "notes.md", data: Buffer.from("# Notes\n\nIn Documents.\n"), parent: folder._id },
    { key: "shared", name: "shared.txt", data: Buffer.from("This file is shared with a public link.\n"), parent: "/" },
    { key: "once", name: "once.txt", data: Buffer.from("This file has a one-time link.\n"), parent: "/" },
  ];

  const plaintextDir = path.join(outputDir, "plaintext");
  const storageOut = path.join(outputDir, "storage");
  fs.mkdirSync(plaintextDir, { recursive: true });
  fs.mkdirSync(storageOut, { recursive: true });

  const manifestFiles = {};
  for (const f of files) {
    const res = expectStatus(
      await request()
        .post("/file-service/upload")
        .set("Cookie", cookie)
        .field("filename", f.name)
        .field("parent", f.parent)
        .field("size", String(f.data.length))
        .attach("file", f.data, f.name),
      200
    );
    fs.writeFileSync(path.join(plaintextDir, f.name), f.data);
    manifestFiles[f.key] = {
      id: res.body._id,
      filename: f.name,
      parent: f.parent,
      size: f.data.length,
      sha256: crypto.createHash("sha256").update(f.data).digest("hex"),
      plaintext: `plaintext/${f.name}`,
    };
  }

  const pictureDoc = await mongoose.connection.db
    .collection("fs.files")
    .findOne({ _id: new mongoose.Types.ObjectId(manifestFiles.picture.id) });
  if (!pictureDoc.metadata.hasThumbnail) throw new Error("thumbnail was not created");
  const thumbRes = expectStatus(
    await request()
      .get(`/file-service/thumbnail/${pictureDoc.metadata.thumbnailID}`)
      .set("Cookie", cookie)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      }),
    200
  );
  fs.writeFileSync(path.join(plaintextDir, "picture.thumbnail.png"), thumbRes.body);

  const publicLink = expectStatus(
    await request().patch(`/file-service/make-public/${manifestFiles.shared.id}`).set("Cookie", cookie),
    200
  ).body;
  const oneTimeLink = expectStatus(
    await request().patch(`/file-service/make-one/${manifestFiles.once.id}`).set("Cookie", cookie),
    200
  ).body;

  const db = mongoose.connection.db;
  const dump = {};
  for (const name of ["users", "fs.files", "folders", "thumbnails"]) {
    dump[name] = await db.collection(name).find({}).sort({ _id: 1 }).toArray();
  }
  fs.writeFileSync(
    path.join(outputDir, "database.json"),
    EJSON.stringify(dump, null, 2, { relaxed: false }) + "\n"
  );

  for (const name of fs.readdirSync(storage)) {
    fs.copyFileSync(path.join(storage, name), path.join(storageOut, name));
  }

  const manifest = {
    description:
      "TEST DATA ONLY. Data written by myDrive's backend at the version below, used by tests/integration/stored-data-compat.test.js. Never regenerate to make a failing test pass; see generate.js.",
    generatedWith: {
      appVersion: require(path.join(ROOT, "package.json")).version,
      node: process.version,
      generatedAt: new Date(sessionIssuedAt).toISOString(),
    },
    user,
    session: {
      uuid: user.uuid,
      refreshToken,
      issuedAtMs: sessionIssuedAt,
    },
    folders: {
      documents: { id: folder._id, name: folder.name, parent: "/" },
      year: { id: subFolder._id, name: subFolder.name, parent: folder._id },
    },
    files: manifestFiles,
    thumbnail: {
      fileKey: "picture",
      thumbnailID: pictureDoc.metadata.thumbnailID,
      plaintext: "plaintext/picture.thumbnail.png",
      sha256: crypto.createHash("sha256").update(thumbRes.body).digest("hex"),
    },
    publicLink: { fileKey: "shared", token: publicLink.token, linkType: "public" },
    oneTimeLink: { fileKey: "once", token: oneTimeLink.token, linkType: "one" },
  };
  fs.writeFileSync(path.join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await mongoose.disconnect();
  await mongo.stop({ doCleanup: true, force: true });
  fs.rmSync(storage, { recursive: true, force: true });
  console.log(`fixtures written to ${outputDir}`);
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
