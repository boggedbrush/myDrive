/**
 * Video thumbnails (VIDEO_THUMBNAILS_ENABLED=true) and a file deleted while
 * its thumbnail is being made: the thumbnail then has no file to attach to,
 * and its row and stored blob are removed again (as for images), on both
 * ways a video thumbnail is made: straight from the stored file, and, when
 * ffmpeg cannot read the stream (an mp4 whose index is at the end), from a
 * temporary copy in TEMP_DIRECTORY.
 *
 * To delete the file at the right moment, the test locks the thumbnails
 * table: the thumbnail's row cannot be inserted until the test has deleted
 * the file's row and lets go.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { Client } = require("pg");
const harness = require("../utils/harness");

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const ffmpegTest = hasFfmpeg ? test : test.skip;

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mydrive-video-test-"));
const tempDirectory = path.join(workDir, "temp") + path.sep;
fs.mkdirSync(tempDirectory);

Object.assign(process.env, {
  VIDEO_THUMBNAILS_ENABLED: "true",
  TEMP_DIRECTORY: tempDirectory,
  TEMP_VIDEO_THUMBNAIL_LIMIT: String(100 * 1024 * 1024),
});

let ctx;
let user;
const videos = {};

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser();
  if (!hasFfmpeg) return;
  const make = (name, args) => {
    const file = path.join(workDir, name);
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", ...args, file]);
    return fs.readFileSync(file);
  };
  // Index (moov) first: ffmpeg reads it from a stream.
  videos.streamable = make("streamable.mp4", [
    "-i", "testsrc=duration=2:size=160x120:rate=10", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
  ]);
  // Index at the end, behind a lot of data: only readable from a file.
  videos.indexAtEnd = make("index-at-end.mp4", [
    "-i", "testsrc=duration=4:size=640x480:rate=25", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p",
  ]);
}, 60000);

afterAll(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

const upload = (name, data) => harness.uploadFile(user.cookie, { name, data });

ffmpegTest("a video gets a thumbnail, also when only a temporary copy can be read", async () => {
  for (const [name, data] of [["streamable.mp4", videos.streamable], ["index-at-end.mp4", videos.indexAtEnd]]) {
    const res = await upload(name, data);
    expect(res.status).toBe(200);
    expect(res.body.metadata.hasThumbnail).toBe(true);
    expect(await ctx.db.thumbnail(res.body.metadata.thumbnailID)).toBeTruthy();
  }
  expect(fs.readdirSync(tempDirectory)).toEqual([]);
}, 60000);

describe.each([
  ["from the stored file", "streamable"],
  ["from a temporary copy", "indexAtEnd"],
])("a file deleted while its thumbnail is made %s", (_how, video) => {
  ffmpegTest("leaves no thumbnail row or blob behind", async () => {
    const thumbnailsBefore = await ctx.db.countThumbnails();
    const storedBefore = harness.storedFileNames();

    const holder = new Client({ connectionString: process.env.DATABASE_URL });
    holder.on("error", () => {});
    await holder.connect();
    let res;
    try {
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE thumbnails IN SHARE ROW EXCLUSIVE MODE");
      // (.then() sends a supertest request.)
      const uploading = upload(`deleted-${video}.mp4`, videos[video]).then((r) => r);
      await harness.waitFor(
        async () =>
          (
            await ctx.db.query(
              `SELECT 1 FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'
                  AND query LIKE 'INSERT INTO thumbnails%'`
            )
          ).length > 0,
        30000,
        10
      );
      const [deleted] = await ctx.db.query(
        "DELETE FROM files WHERE owner_id = $1 AND filename = $2 RETURNING file_path",
        [user.id, `deleted-${video}.mp4`]
      );
      expect(deleted).toBeTruthy();
      await holder.query("ROLLBACK");
      res = await uploading;
    } finally {
      await holder.end();
    }
    expect(res.status).toBe(200);

    expect(await ctx.db.countThumbnails()).toBe(thumbnailsBefore);
    // Only the video's own blob is new (the test deleted its row directly).
    const added = harness.storedFileNames().filter((name) => !storedBefore.includes(name));
    expect(added).toHaveLength(1);
    expect(fs.readdirSync(tempDirectory)).toEqual([]);
  }, 60000);
});
