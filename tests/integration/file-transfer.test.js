/**
 * Byte-level round trips through HTTP on the filesystem storage backend:
 * upload, download, encryption at rest, ranged video streaming, thumbnails,
 * ZIP download, folder upload, public and one-time links, storage usage.
 */
const fs = require("fs");
const AdmZip = require("adm-zip");
const sharp = require("sharp");
const harness = require("../utils/harness");
const {
  userDataKey,
  decryptBlob,
  encryptedSize,
  deterministicBytes,
} = require("../utils/crypto-reference");

const { request, getBinary, uploadFile, uploadFolder, createFolder } = harness;

let ctx;
let user;
let userKey;

const MiB = 1024 * 1024;

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser({ email: "transfer@example.com" });
  const userDoc = await ctx.collections.users.findOne({ email: user.email });
  userKey = userDataKey(userDoc, process.env.KEY);
});

const fileDoc = (id) =>
  ctx.collections.files.findOne({ _id: new ctx.mongoose.Types.ObjectId(id) });

describe("single file upload and download round trip", () => {
  // Busboy is configured with a 2 MiB highWaterMark, so the 2 MiB + 1 and
  // larger sizes cross the upload stream's chunk boundary.
  const sizes = [
    0,
    1,
    5,
    15,
    16,
    17,
    31,
    32,
    33,
    1023,
    65536,
    65537,
    2 * MiB - 1,
    2 * MiB,
    2 * MiB + 1,
    6 * MiB + 13,
  ];

  test.each(sizes)("%d bytes", async (size) => {
    const plaintext = deterministicBytes(size, `size-${size}`);
    const name = `file-${size}.bin`;
    const before = new Set(harness.storedFileNames());

    const upload = await uploadFile(user.cookie, { name, data: plaintext });
    expect(upload.status).toBe(200);
    expect(upload.body.filename).toBe(name);
    expect(upload.body.metadata.owner).toBe(user.id);
    expect(upload.body.metadata.size).toBe(size);

    // Database document after the upload completed.
    const doc = await fileDoc(upload.body._id);
    expect(doc.metadata).not.toHaveProperty("processingFile");
    expect(doc.metadata.parent).toBe("/");
    expect(doc.metadata.parentList).toBe("/");
    expect(doc.metadata.size).toBe(size);
    expect(doc.length).toBe(encryptedSize(size));
    expect(doc.metadata.hasThumbnail).toBe(false);
    expect(doc.metadata.IV.buffer.length).toBe(16);

    // Exactly one new blob on disk, encrypted, and decryptable with the
    // reference description of the format.
    const added = harness.storedFileNames().filter((f) => !before.has(f));
    expect(added).toHaveLength(1);
    const storedPath = harness.storedPathFor(doc);
    expect(added[0]).toBe(require("path").basename(storedPath));
    const stored = fs.readFileSync(storedPath);
    expect(stored.length).toBe(encryptedSize(size));
    if (size >= 16) {
      expect(stored.includes(plaintext.subarray(0, 16))).toBe(false);
    }
    expect(stored.equals(plaintext)).toBe(false);
    expect(decryptBlob(stored, userKey, doc.metadata.IV).equals(plaintext)).toBe(true);

    const download = await getBinary(`/file-service/download/${upload.body._id}`, user.cookie);
    expect(download.status).toBe(200);
    expect(download.headers["content-type"]).toBe("binary/octet-stream");
    expect(download.headers["content-length"]).toBe(String(size));
    expect(download.headers["content-disposition"]).toBe(
      `attachment; filename="${name}"; filename*=UTF-8''${name}`
    );
    expect(download.body.length).toBe(size);
    expect(download.body.equals(plaintext)).toBe(true);
  });

  test("several files uploaded concurrently all round-trip", async () => {
    const files = [3, 4096, 100000, 3 * MiB].map((size, i) => ({
      name: `concurrent-${i}.dat`,
      data: deterministicBytes(size, `concurrent-${i}`),
    }));
    const uploads = await Promise.all(
      files.map((f) => uploadFile(user.cookie, f))
    );
    for (const [i, upload] of uploads.entries()) {
      expect(upload.status).toBe(200);
      const download = await getBinary(`/file-service/download/${upload.body._id}`, user.cookie);
      expect(download.status).toBe(200);
      expect(download.body.equals(files[i].data)).toBe(true);
    }
  });

  test("a file name with non-ASCII characters keeps its name", async () => {
    const name = "résumé ünïcode 文件.txt";
    const upload = await uploadFile(user.cookie, { name, data: Buffer.from("x") });
    expect(upload.status).toBe(200);
    expect(upload.body.filename).toBe(name);
  });

  test("a non-ASCII name is stored and downloaded as UTF-8; the content is intact", async () => {
    const name = "Ελληνικά 日本語 ñ.txt";
    const data = Buffer.from("unicode name");
    const upload = await uploadFile(user.cookie, { name, data });
    expect(upload.status).toBe(200);
    expect((await fileDoc(upload.body._id)).filename).toBe(name);
    const download = await getBinary(`/file-service/download/${upload.body._id}`, user.cookie);
    expect(download.body.equals(data)).toBe(true);
    expect(download.headers["content-disposition"]).toContain(`filename*=UTF-8''${encodeURIComponent(name)}`);
    const search = await request()
      .get(`/file-service/list?search=${encodeURIComponent("日本語")}`)
      .set("Cookie", user.cookie);
    expect(search.body.map((f) => f.filename)).toEqual([name]);
  });

  test("names stored by earlier versions are left as they are", async () => {
    const upload = await uploadFile(user.cookie, { name: "legacy-name.txt", data: Buffer.from("x") });
    const mangled = Buffer.from("café.txt", "utf8").toString("latin1");
    await ctx.collections.files.updateOne({ _id: new ctx.mongoose.Types.ObjectId(upload.body._id) }, { $set: { filename: mangled } });
    const list = await request().get("/file-service/list?search=caf").set("Cookie", user.cookie);
    expect(list.body.map((f) => f.filename)).toEqual([mangled]);
  });

  test("the upload response is the final document, without storage paths or key material", async () => {
    const upload = await uploadFile(user.cookie, { name: "response-shape.txt", data: Buffer.from("abc") });
    expect(upload.status).toBe(200);
    expect(Object.keys(upload.body).sort()).toEqual(["__v", "_id", "filename", "length", "metadata", "uploadDate"]);
    expect(upload.body.metadata).not.toHaveProperty("processingFile");
    expect(upload.body.metadata).not.toHaveProperty("filePath");
    expect(upload.body.metadata).not.toHaveProperty("s3ID");
    expect(upload.body.metadata).not.toHaveProperty("IV");
    expect(upload.body.metadata.size).toBe(3);
    expect(upload.body.metadata.hasThumbnail).toBe(false);
    const doc = await fileDoc(upload.body._id);
    expect(doc.metadata.filePath).toBeDefined();
    expect(doc.metadata.IV).toBeDefined();
  });

  test("no file response carries storage paths or key material", async () => {
    const upload = await uploadFile(user.cookie, { name: "leak-check.txt", data: Buffer.from("leak") });
    const id = upload.body._id;
    const make = await request().patch(`/file-service/make-public/${id}`).set("Cookie", user.cookie);
    const bodies = [
      make.body,
      (await request().get(`/file-service/public/info/${id}/${make.body.token}`)).body,
      (await request().get(`/file-service/info/${id}`).set("Cookie", user.cookie)).body,
      (await request().get("/file-service/list").set("Cookie", user.cookie)).body,
      (await request().get("/file-service/quick-list").set("Cookie", user.cookie)).body,
      (await request().get("/file-service/suggested-list?search=leak").set("Cookie", user.cookie)).body,
      (await request().patch("/file-service/rename").set("Cookie", user.cookie).send({ id, title: "leak-check2.txt" })).body,
      (await request().patch("/file-service/trash").set("Cookie", user.cookie).send({ id })).body,
      (await request().patch("/file-service/restore").set("Cookie", user.cookie).send({ id })).body,
      (await request().get("/user-service/user").set("Cookie", user.cookie)).body,
    ];
    const text = JSON.stringify(bodies);
    expect(text).toContain("leak-check");
    expect(text).not.toContain(process.env.FS_DIRECTORY);
    for (const key of ["filePath", "s3ID", '"IV"', "privateKey", "publicKey", "password", "emailToken", "passwordResetToken", '"tokens"']) {
      expect(text).not.toContain(key);
    }
  });

  test("two files in one upload request are refused, and nothing is kept", async () => {
    const before = new Set(harness.storedFileNames());
    const res = await request()
      .post("/file-service/upload")
      .set("Cookie", user.cookie)
      .field("parent", "/")
      .field("size", "5")
      .attach("file", Buffer.from("first"), "multi-a.txt")
      .attach("file", Buffer.from("second"), "multi-b.txt");
    expect(res.status).toBe(400);
    expect(res.text).toBe("Upload one file per request");
    expect(await ctx.collections.files.countDocuments({ filename: { $in: ["multi-a.txt", "multi-b.txt"] } })).toBe(0);
    await harness.waitFor(() => harness.storedFileNames().every((f) => before.has(f)));
  });

  test("an upload without a file part is a 400", async () => {
    const res = await request().post("/file-service/upload").set("Cookie", user.cookie).field("parent", "/");
    expect(res.status).toBe(400);
    expect(res.text).toBe("No file in the upload");
    const json = await request().post("/file-service/upload").set("Cookie", user.cookie).send({ parent: "/" });
    expect(json.status).toBe(400);
  });

  test("an upload into a folder that does not exist is a 404 and keeps no blob", async () => {
    const before = new Set(harness.storedFileNames());
    const res = await uploadFile(user.cookie, { name: "nowhere.txt", data: Buffer.from("x"), parent: "5f7e5d8d1f962d5a0f5e8a9e" });
    expect(res.status).toBe(404);
    expect(harness.storedFileNames().filter((f) => !before.has(f))).toEqual([]);
  });

  test("an upload aborted by the client leaves no blob and no document", async () => {
    const before = new Set(harness.storedFileNames());
    const net = require("net");
    const { port } = ctx.server.address();
    const boundary = "----abortedboundary";
    const head = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="parent"',
      "",
      "/",
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="aborted.bin"',
      "Content-Type: application/octet-stream",
      "",
      "",
    ].join("\r\n");
    const socket = net.connect(port, "127.0.0.1");
    await new Promise((resolve) => socket.on("connect", resolve));
    socket.write(
      [
        "POST /file-service/upload HTTP/1.1",
        `Host: 127.0.0.1:${port}`,
        `Cookie: ${user.cookie}`,
        `Content-Type: multipart/form-data; boundary=${boundary}`,
        "Content-Length: 10000000",
        "",
        "",
      ].join("\r\n")
    );
    socket.write(head);
    socket.write(deterministicBytes(300000, "aborted"));
    // Wait until the server has started storing the upload, then cut it.
    await harness.waitFor(() => harness.storedFileNames().some((f) => !before.has(f)));
    socket.destroy();
    await harness.waitFor(() => harness.storedFileNames().every((f) => before.has(f)));
    expect(await ctx.collections.files.countDocuments({ filename: "aborted.bin" })).toBe(0);
  });
  test("upload into a folder records the folder as parent", async () => {
    const folder = await createFolder(user.cookie, "upload-target");
    const data = Buffer.from("in a folder");
    const upload = await uploadFile(user.cookie, { name: "inside.txt", data, parent: folder._id });
    expect(upload.status).toBe(200);
    const doc = await fileDoc(upload.body._id);
    expect(doc.metadata.parent).toBe(folder._id);
    expect(doc.metadata.parentList).toBe(`/,${folder._id}`);
    const download = await getBinary(`/file-service/download/${upload.body._id}`, user.cookie);
    expect(download.body.equals(data)).toBe(true);
  });

  test("another user cannot download the file", async () => {
    const other = await harness.createUser({ email: "other-transfer@example.com" });
    const upload = await uploadFile(user.cookie, { name: "private.txt", data: Buffer.from("mine") });
    const res = await getBinary(`/file-service/download/${upload.body._id}`, other.cookie);
    expect(res.status).toBe(404);
    expect(res.body.toString()).toBe("File not found");
  });
});

describe("video streaming with ranges", () => {
  const size = 100000;
  const plaintext = deterministicBytes(size, "video");
  let fileId;
  let videoCookie;

  beforeAll(async () => {
    const upload = await uploadFile(user.cookie, { name: "clip.mp4", data: plaintext });
    expect(upload.status).toBe(200);
    fileId = upload.body._id;
    const doc = await fileDoc(fileId);
    expect(doc.metadata.isVideo).toBe(true);

    const tokenRes = await request()
      .get("/file-service/download/access-token-stream-video")
      .set("Cookie", user.cookie)
      .set("uuid", "video-browser");
    expect(tokenRes.status).toBe(200);
    const cookies = harness.parseSetCookies(tokenRes);
    expect(cookies["video-access-token"]).toBeDefined();
    expect(cookies["video-access-token"].attributes).toMatchObject({
      "max-age": String(24 * 60 * 60),
      path: "/",
      httponly: true,
      samesite: "Strict",
    });
    videoCookie = `video-access-token=${cookies["video-access-token"].value}`;
  });

  const getRange = (range) => {
    const req = getBinary(`/file-service/stream-video/${fileId}`, videoCookie).set("uuid", "video-browser");
    if (range !== undefined) req.set("Range", range);
    return req;
  };

  const expectRange = async (range, start, end) => {
    const res = await getRange(range);
    expect(res.status).toBe(206);
    expect(res.headers["content-type"]).toBe("video/mp4");
    expect(res.headers["accept-ranges"]).toBe("bytes");
    expect(res.headers["content-range"]).toBe(`bytes ${start}-${end}/${size}`);
    expect(res.headers["content-length"]).toBe(String(end - start + 1));
    expect(res.body.length).toBe(end - start + 1);
    expect(res.body.equals(plaintext.subarray(start, end + 1))).toBe(true);
  };

  test("browser probe bytes=0-1", () => expectRange("bytes=0-1", 0, 1));
  test("first bytes bytes=0-1023", () => expectRange("bytes=0-1023", 0, 1023));
  test("block-aligned middle range", () => expectRange("bytes=4096-8191", 4096, 8191));
  test("unaligned middle range longer than one read chunk", () =>
    expectRange("bytes=1000-80005", 1000, 80005)
  );
  test("last bytes", () => expectRange(`bytes=${size - 100}-${size - 1}`, size - 100, size - 1));
  test("open-ended range", () => expectRange("bytes=70001-", 70001, size - 1));
  test("open-ended range from 0 (whole file)", () => expectRange("bytes=0-", 0, size - 1));

  test("short unaligned closed range is cut to its length", () =>
    expectRange("bytes=1000-50005", 1000, 50005)
  );
  test("single byte in the middle of a block", () => expectRange("bytes=1009-1009", 1009, 1009));
  test("range ending past the end is cut to the end", () => expectRange(`bytes=${size - 10}-${size + 500}`, size - 10, size - 1));
  test("suffix range", () => expectRange("bytes=-100", size - 100, size - 1));

  test("a short unaligned closed range writes exactly its Content-Length", async () => {
    const raw = await harness.rawGet(`/file-service/stream-video/${fileId}`, {
      Cookie: videoCookie,
      Range: "bytes=1000-1009",
      uuid: "video-browser",
    });
    expect(raw.statusLine).toBe("HTTP/1.1 206 Partial Content");
    expect(raw.headers["content-length"]).toBe("10");
    expect(raw.headers["content-range"]).toBe(`bytes 1000-1009/${size}`);
    expect(raw.body.equals(plaintext.subarray(1000, 1010))).toBe(true);
  });

  test("range past the end of the file is rejected with 416", async () => {
    const res = await getRange(`bytes=${size + 10}-${size + 20}`);
    expect(res.status).toBe(416);
    expect(res.headers["content-range"]).toBe(`bytes */${size}`);
  });

  test("request without Range header is answered (200 or 206)", async () => {
    const res = await getRange(undefined);
    expect([200, 206]).toContain(res.status);
  });

  test("request without Range header gets 200 with the whole file", async () => {
    const res = await getRange(undefined);
    expect(res.status).toBe(200);
    expect(res.headers["content-length"]).toBe(String(size));
    expect(res.headers["accept-ranges"]).toBe("bytes");
    expect(res.headers["content-range"]).toBeUndefined();
    expect(res.body.equals(plaintext)).toBe(true);
  });

  test("invalid Range header is rejected with 416", async () => {
    const res = await getRange("bytes=abc-def");
    expect(res.status).toBe(416);
    expect(res.headers["content-range"]).toBe(`bytes */${size}`);
  });

  test.each(["bytes=500-400", "items=0-10", "bytes=0-1,5-6", "bytes=-0"])("unsatisfiable or unsupported %s is a 416", async (range) => {
    const res = await getRange(range);
    expect(res.status).toBe(416);
    expect(res.headers["content-range"]).toBe(`bytes */${size}`);
  });

  test("stream endpoint requires the video cookie, not the access token", async () => {
    const res = await getBinary(`/file-service/stream-video/${fileId}`, user.cookie).set("Range", "bytes=0-1");
    expect(res.status).toBe(401);
    expect(res.body.toString()).toBe("Error Authenticating");
  });

  test("removing the stream token revokes the video cookie", async () => {
    const tokenRes = await request()
      .get("/file-service/download/access-token-stream-video")
      .set("Cookie", user.cookie)
      .set("uuid", "video-browser-2");
    const cookie = harness.cookieHeader(tokenRes);
    const ok = await getBinary(`/file-service/stream-video/${fileId}`, cookie).set("Range", "bytes=0-15");
    expect(ok.status).toBe(206);
    const removed = await request().delete("/file-service/remove-stream-video-token").set("Cookie", cookie);
    expect(removed.status).toBe(200);
    expect(harness.parseSetCookies(removed)["video-access-token"].attributes.expires).toBeDefined();
    const after = await getBinary(`/file-service/stream-video/${fileId}`, cookie).set("Range", "bytes=0-15");
    expect(after.status).toBe(401);
  });
});

describe("image thumbnails", () => {
  let image;
  let upload;
  let thumbnailID;

  beforeAll(async () => {
    image = await sharp({
      create: { width: 640, height: 400, channels: 3, background: { r: 200, g: 40, b: 90 } },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 200, height: 100, channels: 3, background: { r: 10, g: 220, b: 30 } },
          })
            .png()
            .toBuffer(),
          left: 100,
          top: 50,
        },
      ])
      .png()
      .toBuffer();
    upload = await uploadFile(user.cookie, { name: "picture.png", data: image });
    expect(upload.status).toBe(200);
    thumbnailID = (await fileDoc(upload.body._id)).metadata.thumbnailID;
  });

  test("upload response reports the thumbnail", () => {
    expect(upload.body.metadata.hasThumbnail).toBe(true);
  });

  test("upload of an image stores an encrypted 300px-wide thumbnail", async () => {
    const doc = await fileDoc(upload.body._id);
    expect(doc.metadata.hasThumbnail).toBe(true);
    expect(doc.metadata.thumbnailID).toBe(thumbnailID);
    expect(upload.body.metadata.thumbnailID).toBe(thumbnailID);
    expect(thumbnailID).toMatch(/^[0-9a-f]{24}$/);

    const thumbDoc = await ctx.collections.thumbnails.findOne({
      _id: new ctx.mongoose.Types.ObjectId(thumbnailID),
    });
    expect(String(thumbDoc.owner)).toBe(user.id);
    expect(thumbDoc.name).toBe("picture.png");
    expect(thumbDoc.s3ID).toBe(require("path").basename(thumbDoc.path));
    const storedThumb = fs.readFileSync(harness.storedPathFor({ metadata: { filePath: thumbDoc.path } }));
    const decrypted = decryptBlob(storedThumb, userKey, thumbDoc.IV);
    const meta = await sharp(decrypted).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(300);
    expect(meta.height).toBe(188);
  });

  test("GET thumbnail/:thumbnailID serves the decrypted thumbnail", async () => {
    const res = await getBinary(`/file-service/thumbnail/${thumbnailID}`, user.cookie);
    expect(res.status).toBe(200);
    const meta = await sharp(res.body).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(300);
    // Pixel check: the composite's green block is visible in the thumbnail.
    const { data, info } = await sharp(res.body).raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    expect(at(5, 5)).toEqual([200, 40, 90]);
    expect(at(90, 50)).toEqual([10, 220, 30]);
  });

  test("GET full-thumbnail/:fileID serves the original image bytes", async () => {
    const res = await getBinary(`/file-service/full-thumbnail/${upload.body._id}`, user.cookie);
    expect(res.status).toBe(200);
    expect(res.body.equals(image)).toBe(true);
  });

  test("thumbnail of another user is not served", async () => {
    const other = await harness.createUser({ email: "thumb-other@example.com" });
    const res = await getBinary(`/file-service/thumbnail/${thumbnailID}`, other.cookie);
    expect(res.status).toBe(404);
  });

  test("a non-image file gets no thumbnail", async () => {
    const res = await uploadFile(user.cookie, { name: "notes.txt", data: Buffer.from("plain text") });
    expect(res.status).toBe(200);
    const doc = await fileDoc(res.body._id);
    expect(doc.metadata.hasThumbnail).toBe(false);
    expect(doc.metadata.thumbnailID).toBe("");
  });

  test("a corrupt image gets no thumbnail", async () => {
    const before = new Set(harness.storedFileNames());
    const thumbsBefore = await ctx.collections.thumbnails.countDocuments({});
    const res = await uploadFile(user.cookie, { name: "corrupt-a.jpg", data: Buffer.from("not really a jpeg") });
    expect(res.status).toBe(200);
    // The thumbnail is made before the response; nothing may appear later.
    const attached = await harness
      .waitFor(async () => (await fileDoc(res.body._id)).metadata.hasThumbnail, 1000)
      .then(() => true, () => false);
    expect(attached).toBe(false);
    expect(await ctx.collections.thumbnails.countDocuments({})).toBe(thumbsBefore);
    // Only the file's own blob was added; the partial thumbnail was removed.
    expect(harness.storedFileNames().filter((f) => !before.has(f))).toEqual([
      require("path").basename((await fileDoc(res.body._id)).metadata.filePath),
    ]);
    const download = await getBinary(`/file-service/download/${res.body._id}`, user.cookie);
    expect(download.body.toString()).toBe("not really a jpeg");
  });
});

describe("folder upload with nested paths", () => {
  const entries = [
    { path: "Album/top.txt", data: Buffer.from("top level") },
    { path: "Album/sub/one.bin", data: deterministicBytes(70000, "one") },
    { path: "Album/sub/deeper/two.txt", data: Buffer.from("two levels down") },
    { path: "Album/other/three.txt", data: Buffer.from("") },
  ];
  let folders;

  beforeAll(async () => {
    const res = await uploadFolder(user.cookie, entries);
    expect(res.status).toBe(200);
    folders = await ctx.collections.folders.find({ owner: user.id, name: { $in: ["Album", "sub", "deeper", "other"] } }).toArray();
  });

  test("creates the folder tree with parents and parentLists", () => {
    const byName = Object.fromEntries(folders.map((f) => [f.name, f]));
    expect(Object.keys(byName).sort()).toEqual(["Album", "deeper", "other", "sub"]);
    const album = byName.Album._id.toString();
    const sub = byName.sub._id.toString();
    expect(byName.Album.parent).toBe("/");
    expect(byName.Album.parentList).toEqual(["/"]);
    expect(byName.sub.parent).toBe(album);
    expect(byName.sub.parentList).toEqual(["/", album]);
    expect(byName.other.parent).toBe(album);
    expect(byName.deeper.parent).toBe(sub);
    expect(byName.deeper.parentList).toEqual(["/", album, sub]);
  });

  test("non-ASCII folder and file names keep their names", async () => {
    const res = await uploadFolder(user.cookie, [{ path: "Données/sous-dossier/über 文件.txt", data: Buffer.from("u") }]);
    expect(res.status).toBe(200);
    const root = await ctx.collections.folders.findOne({ owner: user.id, name: "Données" });
    expect(root).not.toBeNull();
    const sub = await ctx.collections.folders.findOne({ owner: user.id, parent: root._id.toString() });
    expect(sub.name).toBe("sous-dossier");
    const doc = await ctx.collections.files.findOne({ "metadata.owner": user.id, "metadata.parent": sub._id.toString() });
    expect(doc.filename).toBe("über 文件.txt");
  });

  test("a folder upload with an invalid path is a 400 and keeps nothing", async () => {
    const before = new Set(harness.storedFileNames());
    const foldersBefore = await ctx.collections.folders.countDocuments({ owner: user.id });
    const res = await uploadFolder(user.cookie, [
      { path: "Good/fine.txt", data: Buffer.from("fine") },
      { path: "no-folder.txt", data: Buffer.from("bad") },
    ]);
    expect(res.status).toBe(400);
    await harness.waitFor(() => harness.storedFileNames().every((f) => before.has(f)));
    expect(await ctx.collections.folders.countDocuments({ owner: user.id })).toBe(foldersBefore);
    expect(await ctx.collections.files.countDocuments({ filename: "fine.txt" })).toBe(0);
  });

  test("puts each file in its folder and every file round-trips", async () => {
    const byName = Object.fromEntries(folders.map((f) => [f.name, f._id.toString()]));
    const expectedParent = { "top.txt": byName.Album, "one.bin": byName.sub, "two.txt": byName.deeper, "three.txt": byName.other };
    for (const entry of entries) {
      const name = entry.path.split("/").pop();
      const doc = await ctx.collections.files.findOne({ filename: name, "metadata.owner": user.id });
      expect(doc.metadata.parent).toBe(expectedParent[name]);
      expect(doc.metadata).not.toHaveProperty("processingFile");
      expect(doc.metadata.parentList.split(",").pop()).toBe(expectedParent[name]);
      const download = await getBinary(`/file-service/download/${doc._id}`, user.cookie);
      expect(download.status).toBe(200);
      expect(download.body.equals(entry.data)).toBe(true);
    }
  });
});

describe("ZIP download", () => {
  let tree;

  beforeAll(async () => {
    const res = await uploadFolder(user.cookie, [
      { path: "Zipped/a.txt", data: Buffer.from("A") },
      { path: "Zipped/inner/b.bin", data: deterministicBytes(300000, "zip-b") },
      { path: "Zipped/inner/deep/c.txt", data: Buffer.from("C content") },
    ]);
    expect(res.status).toBe(200);
    const rootFolder = await ctx.collections.folders.findOne({ owner: user.id, name: "Zipped" });
    const loose = await uploadFile(user.cookie, { name: "loose.txt", data: Buffer.from("loose file") });
    tree = { rootFolder, loose: loose.body };
  });

  const unzip = (buffer) => {
    const zip = new AdmZip(buffer);
    return Object.fromEntries(
      zip.getEntries().filter((e) => !e.isDirectory).map((e) => [e.entryName, e.getData()])
    );
  };

  test("folders and files given as bracket arrays are zipped with their contents", async () => {
    const res = await getBinary(
      `/folder-service/download-zip?folderIDs[]=${tree.rootFolder._id}&fileIDs[]=${tree.loose._id}`,
      user.cookie
    );
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="myDrive-.*\.zip"$/);
    const entries = unzip(res.body);
    expect(Object.keys(entries).sort()).toEqual([
      "Zipped/a.txt",
      "Zipped/inner/b.bin",
      "Zipped/inner/deep/c.txt",
      "loose.txt",
    ]);
    expect(entries["Zipped/a.txt"].toString()).toBe("A");
    expect(entries["Zipped/inner/b.bin"].equals(deterministicBytes(300000, "zip-b"))).toBe(true);
    expect(entries["Zipped/inner/deep/c.txt"].toString()).toBe("C content");
    expect(entries["loose.txt"].toString()).toBe("loose file");
  });

  test("a folder that is not at the root is zipped with paths from the drive root", async () => {
    const inner = await ctx.collections.folders.findOne({ owner: user.id, name: "inner", parent: tree.rootFolder._id.toString() });
    const res = await getBinary(`/folder-service/download-zip?folderIDs[]=${inner._id}`, user.cookie);
    expect(res.status).toBe(200);
    const entries = unzip(res.body);
    // Paths inside the archive start at the drive root ("Zipped/...") even
    // when only a sub-folder was requested.
    expect(Object.keys(entries).sort()).toEqual(["Zipped/inner/b.bin", "Zipped/inner/deep/c.txt"]);
    expect(entries["Zipped/inner/deep/c.txt"].toString()).toBe("C content");
  });

  test("two files with the same name in one folder get distinct archive names", async () => {
    const folder = await createFolder(user.cookie, "dupes");
    const one = await uploadFile(user.cookie, { name: "same.txt", data: Buffer.from("one"), parent: folder._id });
    const two = await uploadFile(user.cookie, { name: "same.txt", data: Buffer.from("two"), parent: folder._id });
    expect(one.status).toBe(200);
    expect(two.status).toBe(200);
    const res = await getBinary(`/folder-service/download-zip?folderIDs[]=${folder._id}`, user.cookie);
    const entries = unzip(res.body);
    expect(Object.keys(entries).sort()).toEqual(["dupes/same-1.txt", "dupes/same.txt"]);
    expect(Object.values(entries).map((b) => b.toString()).sort()).toEqual(["one", "two"]);
  });

  test("a ZIP request naming an unknown folder answers promptly", async () => {
    const res = await getBinary("/folder-service/download-zip?folderIDs[]=5f7e5d8d1f962d5a0f5e8a9e", user.cookie).timeout(3000);
    expect(res.status).toBe(404);
  });

  test("a ZIP request naming an unknown file is a 404", async () => {
    const res = await getBinary("/folder-service/download-zip?fileIDs[]=5f7e5d8d1f962d5a0f5e8a9e", user.cookie).timeout(3000);
    expect(res.status).toBe(404);
  });

  test("a ZIP whose file blob is missing is a 500 naming the file, not a truncated archive", async () => {
    const up = await uploadFile(user.cookie, { name: "vanishing.txt", data: Buffer.from("gone") });
    fs.rmSync(harness.storedPathFor(await fileDoc(up.body._id)));
    const res = await getBinary(`/folder-service/download-zip?fileIDs[]=${up.body._id}&folderIDs[]=${tree.rootFolder._id}`, user.cookie).timeout(3000);
    expect(res.status).toBe(500);
    expect(res.headers["content-type"]).not.toBe("application/zip");
    expect(res.body.toString()).toBe('The stored data of "vanishing.txt" is missing');
  });

  test("a ZIP of a folder leaves out files trashed separately", async () => {
    const folder = await createFolder(user.cookie, "zip-trash");
    await uploadFile(user.cookie, { name: "kept.txt", data: Buffer.from("kept"), parent: folder._id });
    const gone = await uploadFile(user.cookie, { name: "binned.txt", data: Buffer.from("binned"), parent: folder._id });
    await request().patch("/file-service/trash").set("Cookie", user.cookie).send({ id: gone.body._id });
    const res = await getBinary(`/folder-service/download-zip?folderIDs[]=${folder._id}`, user.cookie);
    expect(Object.keys(unzip(res.body))).toEqual(["zip-trash/kept.txt"]);
  });

  test("downloading a file whose blob is missing is a 500", async () => {
    const up = await uploadFile(user.cookie, { name: "vanishing2.txt", data: Buffer.from("gone") });
    fs.rmSync(harness.storedPathFor(await fileDoc(up.body._id)));
    const res = await getBinary(`/file-service/download/${up.body._id}`, user.cookie);
    expect(res.status).toBe(500);
    expect(res.body.toString()).toBe("Server error");
  });

  test("a single id without brackets is rejected by validation (400)", async () => {
    const res = await request().get(`/folder-service/download-zip?fileIDs=${tree.loose._id}`).set("Cookie", user.cookie);
    expect(res.status).toBe(400);
  });
});

describe("public and one-time links (logged out)", () => {
  let file;
  const data = deterministicBytes(5000, "public");

  beforeEach(async () => {
    const upload = await uploadFile(user.cookie, { name: "shared.bin", data });
    file = upload.body;
  });

  test("public link: info and download work without a session, repeatedly", async () => {
    const make = await request().patch(`/file-service/make-public/${file._id}`).set("Cookie", user.cookie);
    expect(make.status).toBe(200);
    const token = make.body.token;
    expect(make.body.file.metadata.linkType).toBe("public");
    expect(make.body.file.metadata.link).toBe(token);

    const info = await request().get(`/file-service/public/info/${file._id}/${token}`);
    expect(info.status).toBe(200);
    expect(info.body.filename).toBe("shared.bin");

    for (let i = 0; i < 2; i++) {
      const res = await getBinary(`/file-service/public/download/${file._id}/${token}`);
      expect(res.status).toBe(200);
      expect(res.headers["content-length"]).toBe(String(data.length));
      expect(res.body.equals(data)).toBe(true);
    }

    const wrong = await getBinary(`/file-service/public/download/${file._id}/${token}x`);
    expect(wrong.status).toBe(401);

    const removed = await request().patch(`/file-service/remove-link/${file._id}`).set("Cookie", user.cookie);
    expect(removed.status).toBe(200);
    const after = await getBinary(`/file-service/public/download/${file._id}/${token}`);
    expect(after.status).toBe(401);
  });

  test("one-time link: first download works, the second is refused", async () => {
    const make = await request().patch(`/file-service/make-one/${file._id}`).set("Cookie", user.cookie);
    expect(make.status).toBe(200);
    const token = make.body.token;
    expect(make.body.file.metadata.linkType).toBe("one");

    const info = await request().get(`/file-service/public/info/${file._id}/${token}`);
    expect(info.status).toBe(200);

    const first = await getBinary(`/file-service/public/download/${file._id}/${token}`);
    expect(first.status).toBe(200);
    expect(first.body.equals(data)).toBe(true);

    const second = await getBinary(`/file-service/public/download/${file._id}/${token}`);
    expect(second.status).toBe(401);
    expect(second.body.toString()).toBe("File Not Public");

    const doc = await fileDoc(file._id);
    expect(doc.metadata.link).toBeUndefined();
    expect(doc.metadata.linkType).toBeUndefined();
  });
});

describe("storage usage", () => {
  test("myDrive is the sum of the user's stored (encrypted) bytes; disk numbers are consistent", async () => {
    const fresh = await harness.createUser({ email: "usage@example.com" });
    const empty = await request().get("/file-service/storage-usage").set("Cookie", fresh.cookie);
    expect(empty.status).toBe(200);
    expect(empty.body.myDrive).toBe(0);

    await uploadFile(fresh.cookie, { name: "u1.bin", data: deterministicBytes(1000, "u1") });
    await uploadFile(fresh.cookie, { name: "u2.bin", data: deterministicBytes(40, "u2") });
    const res = await request().get("/file-service/storage-usage").set("Cookie", fresh.cookie);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["free", "myDrive", "system", "total", "used"]);
    expect(res.body.myDrive).toBe(encryptedSize(1000) + encryptedSize(40));
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.used).toBeGreaterThan(0);
    expect(res.body.free).toBe(Math.max(0, res.body.total - res.body.used));
    expect(res.body.system).toBe(Math.max(0, res.body.used - res.body.myDrive));
  });
});
