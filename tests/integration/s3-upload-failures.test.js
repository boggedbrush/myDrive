/**
 * Failures while writing to S3 (DB_TYPE=s3).
 *
 * A thumbnail that cannot be made (a ".png" that is not an image, a ".mp4"
 * that ffmpeg cannot read) and an upload the client aborts midway must not
 * crash the server, must leave no object behind and must not leave an
 * unfinished multipart upload (whose parts S3 would keep and bill).
 *
 * The app talks to the local S3 server through a small recording proxy, so
 * the tests can see which S3 requests were sent.
 */
const http = require("http");
const net = require("net");
const { execFileSync } = require("child_process");
const EventEmitter = require("events");
const harness = require("../utils/harness");
const { startS3, configureSdkEndpoint } = require("../utils/s3-local");
const { registerCleanup } = require("../utils/cleanup");
const { deterministicBytes } = require("../utils/crypto-reference");

const { uploadFile, waitFor } = harness;
const BUCKET = "mydrive-test-s3-failures";

let ctx;
let s3;
let user;
const s3Requests = [];

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** Forwards every request to the S3 server and records "METHOD url". */
const startRecordingProxy = (target) =>
  new Promise((resolve) => {
    const { port: targetPort } = new URL(target);
    const server = http.createServer((req, res) => {
      s3Requests.push(`${req.method} ${req.url}`);
      const upstream = http.request(
        { host: "127.0.0.1", port: targetPort, path: req.url, method: req.method, headers: req.headers },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode, upstreamRes.headers);
          upstreamRes.pipe(res);
        }
      );
      upstream.on("error", () => res.destroy());
      req.pipe(upstream);
    });
    server.listen(0, "127.0.0.1", () => {
      registerCleanup(() => {
        server.closeAllConnections();
        return new Promise((r) => server.close(r));
      });
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });

// Records any "error" event emitted on an emitter that has no listener for
// it: Node throws such an error, and inside a promise callback that becomes
// an unhandled rejection, which ends the server process.
const unhandledErrorEvents = [];
const originalEmit = EventEmitter.prototype.emit;

beforeAll(async () => {
  EventEmitter.prototype.emit = function (event, ...args) {
    if (event === "error" && this.listenerCount("error") === 0) {
      unhandledErrorEvents.push(String(args[0] && args[0].message));
    }
    return originalEmit.call(this, event, ...args);
  };
  registerCleanup(() => {
    EventEmitter.prototype.emit = originalEmit;
  });

  s3 = await startS3(BUCKET);
  registerCleanup(() => s3.close());
  Object.assign(process.env, {
    DB_TYPE: "s3",
    S3_ID: "S3RVER",
    S3_KEY: "S3RVER",
    S3_BUCKET: BUCKET,
    VIDEO_THUMBNAILS_ENABLED: "true",
  });
  configureSdkEndpoint(await startRecordingProxy(s3.endpoint));
  ctx = await harness.startApp();
  user = await harness.createUser({ email: "s3-failures@example.com" });
});

beforeEach(() => {
  unhandledErrorEvents.length = 0;
});

/** Waits until the app has sent no S3 request for a while. */
const s3Quiet = async () => {
  let count = -1;
  await waitFor(async () => {
    const quiet = count === s3Requests.length;
    count = s3Requests.length;
    if (!quiet) await new Promise((r) => setTimeout(r, 300));
    return quiet;
  }, 20000);
};

const objectKeysOfFiles = async () =>
  (await ctx.collections.files.find({}).toArray()).map((f) => f.metadata.s3ID).sort();

test("a .png that is not an image is stored without a thumbnail and nothing crashes", async () => {
  const res = await uploadFile(user.cookie, {
    name: "bad.png",
    data: Buffer.from("this is not an image at all"),
  });
  expect(res.status).toBe(200);
  expect(res.body.metadata.hasThumbnail).toBe(false);
  await s3Quiet();

  expect(unhandledErrorEvents).toEqual([]);
  // Only the file's own object: the thumbnail upload left nothing behind.
  expect(await s3.listKeys()).toEqual(await objectKeysOfFiles());
  expect(await ctx.collections.thumbnails.countDocuments()).toBe(0);

  // The server is still serving.
  const down = await harness.getBinary(`/file-service/download/${res.body._id}`, user.cookie);
  expect(down.body.toString()).toBe("this is not an image at all");
});

(hasFfmpeg ? test : test.skip)(
  "a .mp4 that ffmpeg cannot read is stored without a thumbnail and leaves no thumbnail object",
  async () => {
    const res = await uploadFile(user.cookie, {
      name: "bad.mp4",
      data: deterministicBytes(64 * 1024, "not-a-video"),
    });
    expect(res.status).toBe(200);
    expect(res.body.metadata.hasThumbnail).toBe(false);
    await s3Quiet();

    expect(unhandledErrorEvents).toEqual([]);
    expect(await s3.listKeys()).toEqual(await objectKeysOfFiles());
    expect(await ctx.collections.thumbnails.countDocuments()).toBe(0);
  }
);

test("an upload aborted by the client midway aborts its multipart upload and leaves nothing", async () => {
  const before = await ctx.collections.files.countDocuments();
  const { port } = ctx.server.address();
  const boundary = "----abort-boundary";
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
  await new Promise((r) => socket.on("connect", r));
  socket.write(
    [
      "POST /file-service/upload HTTP/1.1",
      `Host: 127.0.0.1:${port}`,
      `Cookie: ${user.cookie}`,
      `Content-Type: multipart/form-data; boundary=${boundary}`,
      "Content-Length: 40000000",
      "",
      "",
    ].join("\r\n")
  );
  socket.write(head);
  for (let i = 0; i < 4; i++) {
    socket.write(deterministicBytes(3 * 1024 * 1024, `abort-${i}`));
  }
  // At least one 5 MB part has gone to S3, so a multipart upload exists.
  await waitFor(() => s3Requests.some((r) => /^PUT .*[?&]partNumber=/.test(r)), 20000);
  socket.destroy();

  await waitFor(() => s3Requests.some((r) => /^DELETE .*[?&]uploadId=/.test(r)), 20000);
  await s3Quiet();

  expect(unhandledErrorEvents).toEqual([]);
  expect(await ctx.collections.files.countDocuments()).toBe(before);
  expect(await s3.listKeys()).toEqual(await objectKeysOfFiles());
  expect(s3Requests.some((r) => /^POST .*[?&]uploadId=/.test(r))).toBe(false);
});
