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

  // Known bug: non-ASCII file names are decoded as latin1 by busboy (its
  // default parameter charset), so a UTF-8 name is stored as mojibake.
  test.failing("a file name with non-ASCII characters keeps its name", async () => {
    const name = "résumé ünïcode 文件.txt";
    const upload = await uploadFile(user.cookie, { name, data: Buffer.from("x") });
    expect(upload.status).toBe(200);
    expect(upload.body.filename).toBe(name);
  });

  test("current behaviour: a UTF-8 file name is stored decoded as latin1; the content is intact", async () => {
    const name = "résumé ünïcode 文件.txt";
    const data = Buffer.from("unicode name");
    const upload = await uploadFile(user.cookie, { name, data });
    expect(upload.status).toBe(200);
    const mangled = Buffer.from(name, "utf8").toString("latin1");
    expect(upload.body.filename).toBe(mangled);
    const download = await getBinary(`/file-service/download/${upload.body._id}`, user.cookie);
    expect(download.body.equals(data)).toBe(true);
    expect(download.headers["content-disposition"]).toContain(
      `filename*=UTF-8''${encodeURIComponent(mangled)}`
    );
  });

  test("current behaviour: the upload response is the document as first inserted", async () => {
    const upload = await uploadFile(user.cookie, { name: "response-shape.txt", data: Buffer.from("abc") });
    expect(upload.status).toBe(200);
    // It still says processingFile: true and exposes the server-side path.
    expect(upload.body.metadata.processingFile).toBe(true);
    expect(upload.body.metadata.filePath).toBe(
      process.env.FS_DIRECTORY + require("path").basename(upload.body.metadata.filePath)
    );
    expect(upload.body.metadata.IV).toEqual({ type: "Buffer", data: expect.any(Array) });
    expect(Object.keys(upload.body).sort()).toEqual(["__v", "_id", "filename", "length", "metadata", "uploadDate"]);
  });

  test("current behaviour: two files in one upload request finalise only one of them", async () => {
    const res = await request()
      .post("/file-service/upload")
      .set("Cookie", user.cookie)
      .field("parent", "/")
      .field("size", "5")
      .attach("file", Buffer.from("first"), "multi-a.txt")
      .attach("file", Buffer.from("second"), "multi-b.txt");
    expect(res.status).toBe(200);
    // Whichever part finishes first is answered and finalised.
    const names = ["multi-a.txt", "multi-b.txt"];
    expect(names).toContain(res.body.filename);
    const otherName = names.find((n) => n !== res.body.filename);
    const other = await harness.waitFor(() => ctx.collections.files.findOne({ filename: otherName }));
    const answered = await ctx.collections.files.findOne({ filename: res.body.filename });
    expect(answered.metadata).not.toHaveProperty("processingFile");
    // The other file is stored but never finalised: it stays marked as
    // processing (hidden from lists) while counting towards storage usage.
    expect(other.metadata.processingFile).toBe(true);
    expect(fs.existsSync(harness.storedPathFor(other))).toBe(true);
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

  // Known bug: a closed range that starts off a 16-byte boundary and is
  // shorter than the first chunk read from storage (64 KiB on the
  // filesystem) sends more bytes than its Content-Length: the first
  // decrypted chunk is trimmed at the start but not at the end.
  test.failing("short unaligned closed range is cut to its length", () =>
    expectRange("bytes=1000-50005", 1000, 50005)
  );

  test("current behaviour: short unaligned closed range writes past its Content-Length", async () => {
    const raw = await harness.rawGet(`/file-service/stream-video/${fileId}`, {
      Cookie: videoCookie,
      Range: "bytes=1000-1009",
      uuid: "video-browser",
    });
    expect(raw.statusLine).toBe("HTTP/1.1 206 Partial Content");
    expect(raw.headers["content-length"]).toBe("10");
    expect(raw.headers["content-range"]).toBe(`bytes 1000-1009/${size}`);
    // The declared 10 bytes are correct, but the server keeps writing.
    expect(raw.body.subarray(0, 10).equals(plaintext.subarray(1000, 1010))).toBe(true);
    expect(raw.body.length).toBeGreaterThan(10);
    expect(raw.body.equals(plaintext.subarray(1000, 1000 + raw.body.length))).toBe(true);
  });

  // Known bug: a range starting beyond the end of the file is answered with
  // 206 and an impossible Content-Range instead of 416.
  test.failing("range past the end of the file is rejected with 416", async () => {
    const res = await getRange(`bytes=${size + 10}-${size + 20}`);
    expect(res.status).toBe(416);
  });

  // Known bug: a request without a Range header crashes the handler
  // (headers.range is read unguarded) and gets a 500.
  test.failing("request without Range header is answered (200 or 206)", async () => {
    const res = await getRange(undefined);
    expect([200, 206]).toContain(res.status);
  });

  test("current behaviour: request without Range header gets 500", async () => {
    const res = await getRange(undefined);
    expect(res.status).toBe(500);
    expect(res.body.toString()).toBe("Server error");
  });

  // Known bug: a syntactically invalid Range header is not rejected with
  // 416 (start parses as NaN).
  test.failing("invalid Range header is rejected with 416", async () => {
    const res = await getRange("bytes=abc-def");
    expect(res.status).toBe(416);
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

  // Known bug: the upload response is the document from before the
  // thumbnail was attached (setThumbnail returns the pre-update document).
  test.failing("upload response reports the thumbnail", () => {
    expect(upload.body.metadata.hasThumbnail).toBe(true);
  });

  test("upload of an image stores an encrypted 300px-wide thumbnail", async () => {
    expect(upload.body.metadata.hasThumbnail).toBe(false);
    const doc = await fileDoc(upload.body._id);
    expect(doc.metadata.hasThumbnail).toBe(true);
    expect(doc.metadata.thumbnailID).toBe(thumbnailID);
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

  // Known bug: when sharp cannot read an "image", an empty thumbnail is
  // still stored and attached to the file.
  test.failing("a corrupt image gets no thumbnail", async () => {
    const res = await uploadFile(user.cookie, { name: "corrupt-a.jpg", data: Buffer.from("not really a jpeg") });
    expect(res.status).toBe(200);
    // The empty thumbnail is attached shortly after the response; give it
    // two seconds to appear.
    const attached = await harness
      .waitFor(async () => (await fileDoc(res.body._id)).metadata.hasThumbnail, 2000)
      .then(() => true, () => false);
    expect(attached).toBe(false);
  });

  test("current behaviour: a corrupt image upload succeeds with an empty thumbnail attached", async () => {
    const res = await uploadFile(user.cookie, { name: "corrupt-b.jpg", data: Buffer.from("not really a jpeg") });
    expect(res.status).toBe(200);
    const doc = await harness.waitFor(async () => {
      const d = await fileDoc(res.body._id);
      return d.metadata.hasThumbnail ? d : null;
    });
    const thumb = await getBinary(`/file-service/thumbnail/${doc.metadata.thumbnailID}`, user.cookie);
    expect(thumb.status).toBe(200);
    expect(thumb.body.length).toBe(0);
    const download = await getBinary(`/file-service/download/${doc._id}`, user.cookie);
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

  // Known bug: any failing ZIP task (unknown folder id, missing blob) is
  // swallowed by the queue worker, which then never completes, so the
  // response never ends.
  test.failing("a ZIP request naming an unknown folder answers promptly", async () => {
    const res = await getBinary("/folder-service/download-zip?folderIDs[]=5f7e5d8d1f962d5a0f5e8a9e", user.cookie).timeout(3000);
    expect(res.status).toBeGreaterThanOrEqual(200);
  });

  test("current behaviour: a ZIP whose file blob is missing never finishes", async () => {
    const up = await uploadFile(user.cookie, { name: "vanishing.txt", data: Buffer.from("gone") });
    fs.rmSync(harness.storedPathFor(await fileDoc(up.body._id)));
    const outcome = await getBinary(`/folder-service/download-zip?fileIDs[]=${up.body._id}`, user.cookie)
      .timeout(1500)
      .then(() => "answered", (e) => (e.timeout ? "timed out" : `error ${e.message}`));
    expect(outcome).toBe("timed out");
  });

  test("current behaviour: downloading a file whose blob is missing is a 500", async () => {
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
