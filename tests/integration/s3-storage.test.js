/**
 * The S3 storage path (DB_TYPE=s3) against an in-process S3-compatible
 * server (s3rver). Everything goes through the app over HTTP; the bucket is
 * inspected over the plain S3 REST API, not through the AWS SDK, so these
 * tests survive the move from AWS SDK v2 to v3 (see tests/utils/s3-local.js
 * for the one SDK-specific setup line).
 */
const harness = require("../utils/harness");
const { startS3, configureSdkEndpoint } = require("../utils/s3-local");
const { registerCleanup } = require("../utils/cleanup");
const { userDataKey, decryptBlob, encryptedSize, deterministicBytes } = require("../utils/crypto-reference");

const { request, getBinary, uploadFile, createFolder } = harness;
const BUCKET = "mydrive-test-bucket";
let ctx;
let s3;
let user;
let userKey;

beforeAll(async () => {
  s3 = await startS3(BUCKET);
  registerCleanup(() => s3.close());
  Object.assign(process.env, {
    DB_TYPE: "s3",
    S3_ID: "S3RVER",
    S3_KEY: "S3RVER",
    S3_BUCKET: BUCKET,
  });
  configureSdkEndpoint(s3.endpoint);
  ctx = await harness.startApp();
  user = await harness.createUser({ email: "s3@example.com" });
  userKey = userDataKey(await ctx.collections.users.findOne({ email: user.email }), process.env.KEY);
});

const fileDoc = (id) => ctx.collections.files.findOne({ _id: new ctx.mongoose.Types.ObjectId(id) });

describe("upload and download through S3", () => {
  test.each([0, 17, 3 * 1024 * 1024 + 5])("%d bytes round-trip; the object is the encrypted blob", async (size) => {
    const data = deterministicBytes(size, `s3-${size}`);
    const keysBefore = await s3.listKeys();
    const up = await uploadFile(user.cookie, { name: `s3-${size}.bin`, data });
    expect(up.status).toBe(200);
    const doc = await fileDoc(up.body._id);
    expect(doc.metadata.filePath).toBeUndefined();
    expect(doc.metadata.s3ID).toMatch(/^[0-9a-f-]{36}$/);
    // On S3 the stored length is the client-supplied size, not the blob size.
    expect(doc.length).toBe(size);
    expect(doc.metadata).not.toHaveProperty("processingFile");

    const keysAfter = await s3.listKeys();
    expect(keysAfter.filter((k) => !keysBefore.includes(k))).toEqual([doc.metadata.s3ID]);
    const object = await s3.getObject(doc.metadata.s3ID);
    expect(object.length).toBe(encryptedSize(size));
    if (size >= 16) expect(object.includes(data.subarray(0, 16))).toBe(false);
    expect(decryptBlob(object, userKey, doc.metadata.IV).equals(data)).toBe(true);

    const down = await getBinary(`/file-service/download/${up.body._id}`, user.cookie);
    expect(down.status).toBe(200);
    expect(down.body.equals(data)).toBe(true);
  });

  test("public link download reads from S3", async () => {
    const data = Buffer.from("public from s3");
    const up = await uploadFile(user.cookie, { name: "pub.txt", data });
    const make = await request().patch(`/file-service/make-public/${up.body._id}`).set("Cookie", user.cookie);
    const res = await getBinary(`/file-service/public/download/${up.body._id}/${make.body.token}`);
    expect(res.status).toBe(200);
    expect(res.body.equals(data)).toBe(true);
  });

  test("ZIP download reads from S3", async () => {
    const folder = await createFolder(user.cookie, "s3zip");
    await uploadFile(user.cookie, { name: "z.txt", data: Buffer.from("zipped from s3"), parent: folder._id });
    const res = await getBinary(`/folder-service/download-zip?folderIDs[]=${folder._id}`, user.cookie);
    expect(res.status).toBe(200);
    const AdmZip = require("adm-zip");
    const entries = new AdmZip(res.body).getEntries();
    expect(entries.map((e) => e.entryName)).toEqual(["s3zip/z.txt"]);
    expect(entries[0].getData().toString()).toBe("zipped from s3");
  });

  test("storage usage on S3 reports only the user's total (no disk numbers)", async () => {
    const fresh = await harness.createUser();
    await uploadFile(fresh.cookie, { name: "a.bin", data: Buffer.alloc(100) });
    const res = await request().get("/file-service/storage-usage").set("Cookie", fresh.cookie);
    expect(res.body).toEqual({ used: 100, total: null, system: 0, myDrive: 100, free: null });
  });
});

describe("ranged reads through S3 (video streaming)", () => {
  const size = 50000;
  const data = deterministicBytes(size, "s3-video");
  let id;
  let videoCookie;

  beforeAll(async () => {
    const up = await uploadFile(user.cookie, { name: "s3clip.mp4", data });
    id = up.body._id;
    const tok = await request().get("/file-service/download/access-token-stream-video").set("Cookie", user.cookie);
    videoCookie = harness.cookieHeader(tok);
  });

  test.each([
    [0, 1],
    [0, size - 1],
    [4096, 8191],
    [1003, size - 1],
    [size - 33, size - 1],
  ])("bytes=%d-%d", async (start, end) => {
    const res = await getBinary(`/file-service/stream-video/${id}`, videoCookie).set("Range", `bytes=${start}-${end}`);
    expect(res.status).toBe(206);
    expect(res.headers["content-range"]).toBe(`bytes ${start}-${end}/${size}`);
    expect(res.body.equals(data.subarray(start, end + 1))).toBe(true);
  });

  test.each([
    [1000, 1009],
    [17, 17],
    [15, 16],
  ])("short unaligned bytes=%d-%d is exactly its length", async (start, end) => {
    const raw = await harness.rawGet(`/file-service/stream-video/${id}`, { Cookie: videoCookie, Range: `bytes=${start}-${end}` });
    expect(raw.statusLine).toBe("HTTP/1.1 206 Partial Content");
    expect(raw.headers["content-length"]).toBe(String(end - start + 1));
    expect(raw.body.equals(data.subarray(start, end + 1))).toBe(true);
  });

  test("without a Range header the whole file is sent with 200", async () => {
    const res = await getBinary(`/file-service/stream-video/${id}`, videoCookie);
    expect(res.status).toBe(200);
    expect(res.headers["content-length"]).toBe(String(size));
    expect(res.body.equals(data)).toBe(true);
  });

  test.each([`bytes=${size}-`, `bytes=${size + 5}-${size + 9}`, "bytes=x-y"])("%s is a 416", async (range) => {
    const res = await getBinary(`/file-service/stream-video/${id}`, videoCookie).set("Range", range);
    expect(res.status).toBe(416);
    expect(res.headers["content-range"]).toBe(`bytes */${size}`);
  });
});

describe("failures and cleanup on S3", () => {
  test("the upload response carries no object key or IV", async () => {
    const up = await uploadFile(user.cookie, { name: "shape.txt", data: Buffer.from("shape") });
    expect(up.status).toBe(200);
    expect(up.body.metadata).not.toHaveProperty("s3ID");
    expect(up.body.metadata).not.toHaveProperty("IV");
    expect(up.body.metadata).not.toHaveProperty("filePath");
  });

  test("a refused upload leaves no object behind", async () => {
    const before = await s3.listKeys();
    const nowhere = await uploadFile(user.cookie, { name: "nowhere.txt", data: Buffer.from("x"), parent: "5f7e5d8d1f962d5a0f5e8a9e" });
    expect(nowhere.status).toBe(404);
    const two = await request()
      .post("/file-service/upload")
      .set("Cookie", user.cookie)
      .field("parent", "/")
      .attach("file", Buffer.from("first"), "a.txt")
      .attach("file", Buffer.from("second"), "b.txt");
    expect(two.status).toBe(400);
    await harness.waitFor(async () => (await s3.listKeys()).length === before.length);
    expect(await s3.listKeys()).toEqual(before);
  });

  test("a file whose object is missing can still be deleted", async () => {
    const up = await uploadFile(user.cookie, { name: "gone.txt", data: Buffer.from("gone") });
    const doc = await fileDoc(up.body._id);
    await s3.deleteObject(doc.metadata.s3ID);
    expect(await s3.getObject(doc.metadata.s3ID)).toBeNull();
    const res = await request().delete("/file-service/remove").set("Cookie", user.cookie).send({ id: up.body._id });
    expect(res.status).toBe(200);
    expect(await fileDoc(up.body._id)).toBeNull();
  });

  test("a file whose thumbnail document and object are missing can still be deleted", async () => {
    const sharp = require("sharp");
    const png = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#aa0000" } }).png().toBuffer();
    const up = await uploadFile(user.cookie, { name: "thumbless.png", data: png });
    const doc = await fileDoc(up.body._id);
    expect(doc.metadata.hasThumbnail).toBe(true);
    const thumbDoc = await ctx.collections.thumbnails.findOne({ _id: new ctx.mongoose.Types.ObjectId(doc.metadata.thumbnailID) });
    await s3.deleteObject(thumbDoc.s3ID);
    await ctx.collections.thumbnails.deleteOne({ _id: thumbDoc._id });
    const res = await request().delete("/file-service/remove").set("Cookie", user.cookie).send({ id: up.body._id });
    expect(res.status).toBe(200);
    expect(await s3.getObject(doc.metadata.s3ID)).toBeNull();
  });

  test("a ZIP with a missing object is a 500, not a truncated archive", async () => {
    const up = await uploadFile(user.cookie, { name: "zip-gone.txt", data: Buffer.from("gone") });
    await s3.deleteObject((await fileDoc(up.body._id)).metadata.s3ID);
    const res = await getBinary(`/folder-service/download-zip?fileIDs[]=${up.body._id}`, user.cookie).timeout(3000);
    expect(res.status).toBe(500);
    expect(res.body.toString()).toBe('The stored data of "zip-gone.txt" is missing');
  });

  test("trash a nested folder, restore it in place, then empty the trash: objects gone, usage drops", async () => {
    const fresh = await harness.createUser();
    const top = await createFolder(fresh.cookie, "top");
    const mid = await createFolder(fresh.cookie, "mid", top._id);
    const leaf = await createFolder(fresh.cookie, "leaf", mid._id);
    const a = await uploadFile(fresh.cookie, { name: "a.bin", data: Buffer.alloc(100, 1), parent: mid._id });
    const b = await uploadFile(fresh.cookie, { name: "b.bin", data: Buffer.alloc(200, 2), parent: leaf._id });
    await uploadFile(fresh.cookie, { name: "keep.bin", data: Buffer.alloc(50, 3), parent: top._id });
    const keys = [(await fileDoc(a.body._id)).metadata.s3ID, (await fileDoc(b.body._id)).metadata.s3ID];
    const usage = async () => (await request().get("/file-service/storage-usage").set("Cookie", fresh.cookie)).body.myDrive;
    expect(await usage()).toBe(350);

    const patch = (url, body) => request().patch(url).set("Cookie", fresh.cookie).send(body);
    await patch("/folder-service/trash", { id: mid._id });
    expect((await fileDoc(b.body._id)).metadata.trashed).toBe(true);
    await patch("/folder-service/restore", { id: mid._id });
    const restored = await ctx.collections.folders.findOne({ _id: new ctx.mongoose.Types.ObjectId(mid._id) });
    expect(restored.parent).toBe(top._id);
    expect((await fileDoc(b.body._id)).metadata.trashed).toBeNull();

    await patch("/folder-service/trash", { id: mid._id });
    const empty = await request().delete("/folder-service/empty-trash").set("Cookie", fresh.cookie);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ files: 2, folders: 2 });
    for (const k of keys) expect(await s3.getObject(k)).toBeNull();
    expect(await usage()).toBe(50);
  });
});

describe("thumbnails and deletion on S3", () => {
  test("an image gets an encrypted thumbnail object; deleting the file removes both objects", async () => {
    const sharp = require("sharp");
    const png = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#336699" } }).png().toBuffer();
    const up = await uploadFile(user.cookie, { name: "s3img.png", data: png });
    const doc = await harness.waitFor(async () => {
      const d = await fileDoc(up.body._id);
      return d.metadata.hasThumbnail ? d : null;
    });
    const thumbDoc = await ctx.collections.thumbnails.findOne({ _id: new ctx.mongoose.Types.ObjectId(doc.metadata.thumbnailID) });
    const thumbObject = await s3.getObject(thumbDoc.s3ID);
    expect(thumbObject).not.toBeNull();
    const meta = await sharp(decryptBlob(thumbObject, userKey, thumbDoc.IV)).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["png", 300, 150]);

    const thumb = await getBinary(`/file-service/thumbnail/${doc.metadata.thumbnailID}`, user.cookie);
    expect(thumb.status).toBe(200);
    expect((await sharp(thumb.body).metadata()).width).toBe(300);
    const full = await getBinary(`/file-service/full-thumbnail/${up.body._id}`, user.cookie);
    expect(full.body.equals(png)).toBe(true);

    const del = await request().delete("/file-service/remove").set("Cookie", user.cookie).send({ id: up.body._id });
    expect(del.status).toBe(200);
    expect(await s3.getObject(doc.metadata.s3ID)).toBeNull();
    expect(await s3.getObject(thumbDoc.s3ID)).toBeNull();
    expect(await fileDoc(up.body._id)).toBeNull();
  });

  test("deleting a folder removes the objects of the files in it", async () => {
    const folder = await createFolder(user.cookie, "s3del");
    const a = await uploadFile(user.cookie, { name: "a.txt", data: Buffer.from("a"), parent: folder._id });
    const b = await uploadFile(user.cookie, { name: "b.txt", data: Buffer.from("b"), parent: folder._id });
    const keys = [(await fileDoc(a.body._id)).metadata.s3ID, (await fileDoc(b.body._id)).metadata.s3ID];
    for (const k of keys) expect(await s3.getObject(k)).not.toBeNull();
    const res = await request().delete("/folder-service/remove").set("Cookie", user.cookie).send({ id: folder._id });
    expect(res.status).toBe(200);
    for (const k of keys) expect(await s3.getObject(k)).toBeNull();
  });
});
