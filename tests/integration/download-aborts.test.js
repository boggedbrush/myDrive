/**
 * Downloads that the client abandons midway must release what they hold
 * (the open stored file, the S3 request); the public link download (no
 * login) must behave like the logged-in one, not serve files in the trash,
 * and use up a one-time link only once a download has completed.
 *
 * Open files are counted through /proc/self/fd (Linux), the descriptors of
 * this process, which runs the server.
 */
const fs = require("fs");
const net = require("net");
const harness = require("../utils/harness");
const { deterministicBytes } = require("../utils/crypto-reference");

const { request, getBinary, uploadFile } = harness;
let ctx;
let user;
let big;
let bigDoc;
const BIG = deterministicBytes(24 * 1024 * 1024, "abort-big");

const hasProcFd = fs.existsSync("/proc/self/fd");
const procTest = hasProcFd ? test : test.skip;

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser({ email: "aborts@example.com" });
  const up = await uploadFile(user.cookie, { name: "big.bin", data: BIG });
  expect(up.status).toBe(200);
  big = up.body;
  bigDoc = await ctx.collections.files.findOne({ _id: new ctx.mongoose.Types.ObjectId(big._id) });
});

/** Descriptors of this process open on files in the storage directory. */
const openStoredFiles = () => {
  const dir = process.env.FS_DIRECTORY.replace(/\/$/, "");
  return fs
    .readdirSync("/proc/self/fd")
    .map((fd) => {
      try {
        return fs.readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        return "";
      }
    })
    .filter((target) => target.startsWith(dir + "/"));
};

/** GET over a raw socket; closes the connection once some body arrived. */
const abortAfterFirstBytes = async (path, cookie) => {
  const { port } = ctx.server.address();
  const socket = net.connect(port, "127.0.0.1");
  await new Promise((r) => socket.on("connect", r));
  socket.write(
    [`GET ${path} HTTP/1.1`, "Host: 127.0.0.1", ...(cookie ? [`Cookie: ${cookie}`] : []), "", ""].join("\r\n")
  );
  let received = 0;
  await new Promise((resolve) => {
    socket.on("data", (chunk) => {
      received += chunk.length;
      // Past the headers and well into the body, far from its end.
      if (received > 256 * 1024) resolve();
    });
    socket.on("close", resolve);
  });
  socket.destroy();
  return received;
};

const expectNoOpenStoredFiles = async () => {
  await harness.waitFor(() => openStoredFiles().length === 0, 5000).catch(() => {});
  expect(openStoredFiles()).toEqual([]);
};

describe("aborted downloads close the stored file", () => {
  procTest("download", async () => {
    for (let i = 0; i < 3; i++) {
      expect(await abortAfterFirstBytes(`/file-service/download/${big._id}`, user.cookie)).toBeLessThan(BIG.length);
    }
    await expectNoOpenStoredFiles();
  });

  procTest("ZIP download", async () => {
    for (let i = 0; i < 3; i++) {
      await abortAfterFirstBytes(`/folder-service/download-zip?fileIDs[]=${big._id}`, user.cookie);
    }
    await expectNoOpenStoredFiles();
  });

  procTest("public link download", async () => {
    const make = await request().patch(`/file-service/make-public/${big._id}`).set("Cookie", user.cookie);
    for (let i = 0; i < 3; i++) {
      await abortAfterFirstBytes(`/file-service/public/download/${big._id}/${make.body.token}`);
    }
    await expectNoOpenStoredFiles();
    await request().patch(`/file-service/remove-link/${big._id}`).set("Cookie", user.cookie);
  });

  procTest("thumbnail", async () => {
    // A thumbnail document whose blob is large (the big file's), so that
    // the client can leave while it is being read.
    const { insertedId } = await ctx.collections.thumbnails.insertOne({
      name: "big.bin",
      owner: user.id,
      IV: bigDoc.metadata.IV,
      path: bigDoc.metadata.filePath,
      s3ID: "unused",
    });
    for (let i = 0; i < 3; i++) {
      await abortAfterFirstBytes(`/file-service/thumbnail/${insertedId}`, user.cookie);
    }
    await expectNoOpenStoredFiles();
    await ctx.collections.thumbnails.deleteOne({ _id: insertedId });
  });

  test("the server still serves complete downloads afterwards", async () => {
    const res = await getBinary(`/file-service/download/${big._id}`, user.cookie);
    expect(res.status).toBe(200);
    expect(res.body.equals(BIG)).toBe(true);
  });
});

describe("public links", () => {
  test("a file in the trash is not served by its public link", async () => {
    const up = await uploadFile(user.cookie, { name: "binned.txt", data: Buffer.from("binned") });
    const make = await request().patch(`/file-service/make-public/${up.body._id}`).set("Cookie", user.cookie);
    expect((await getBinary(`/file-service/public/download/${up.body._id}/${make.body.token}`)).status).toBe(200);
    await request().patch("/file-service/trash").set("Cookie", user.cookie).send({ id: up.body._id });
    const info = await request().get(`/file-service/public/info/${up.body._id}/${make.body.token}`);
    expect(info.status).toBe(401);
    const res = await getBinary(`/file-service/public/download/${up.body._id}/${make.body.token}`);
    expect(res.status).toBe(401);
    expect(res.body.toString()).toBe("File Not Public");
    // Back out of the trash, the link works again.
    await request().patch("/file-service/restore").set("Cookie", user.cookie).send({ id: up.body._id });
    expect((await getBinary(`/file-service/public/download/${up.body._id}/${make.body.token}`)).status).toBe(200);
  });

  test("a public download whose blob is missing is a 500, like the logged-in download", async () => {
    const up = await uploadFile(user.cookie, { name: "vanishing.txt", data: Buffer.from("gone") });
    const make = await request().patch(`/file-service/make-public/${up.body._id}`).set("Cookie", user.cookie);
    const doc = await ctx.collections.files.findOne({ _id: new ctx.mongoose.Types.ObjectId(up.body._id) });
    fs.rmSync(harness.storedPathFor(doc));
    const res = await getBinary(`/file-service/public/download/${up.body._id}/${make.body.token}`).timeout(5000);
    expect(res.status).toBe(500);
    expect(res.body.toString()).toBe("Server error");
  });

  test("an aborted one-time download does not use up the link; a completed one does", async () => {
    const make = await request().patch(`/file-service/make-one/${big._id}`).set("Cookie", user.cookie);
    const token = make.body.token;
    const url = `/file-service/public/download/${big._id}/${token}`;

    expect(await abortAfterFirstBytes(url)).toBeLessThan(BIG.length);
    await harness.waitFor(async () => {
      if (!hasProcFd) return true;
      return openStoredFiles().length === 0;
    }, 5000);

    const doc = await ctx.collections.files.findOne({ _id: bigDoc._id });
    expect(doc.metadata.link).toBe(token);

    const full = await getBinary(url);
    expect(full.status).toBe(200);
    expect(full.body.equals(BIG)).toBe(true);

    const again = await getBinary(url);
    expect(again.status).toBe(401);
    expect(again.body.toString()).toBe("File Not Public");
  });

  test("while a one-time download runs, a second request for the link is refused", async () => {
    const make = await request().patch(`/file-service/make-one/${big._id}`).set("Cookie", user.cookie);
    const url = `/file-service/public/download/${big._id}/${make.body.token}`;
    const { port } = ctx.server.address();
    const socket = net.connect(port, "127.0.0.1");
    await new Promise((r) => socket.on("connect", r));
    socket.pause();
    socket.write([`GET ${url} HTTP/1.1`, "Host: 127.0.0.1", "", ""].join("\r\n"));
    // The first download is under way (and stalled: its client reads nothing).
    if (hasProcFd) await harness.waitFor(() => openStoredFiles().length > 0, 5000);
    else await new Promise((r) => setTimeout(r, 300));
    const second = await getBinary(url);
    expect(second.status).toBe(401);
    socket.destroy();
  });
});
