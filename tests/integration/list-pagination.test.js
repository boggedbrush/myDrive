/**
 * Paging through a date-sorted file listing the way the web client does:
 * each page starts after the upload date of the last file of the previous
 * one (startAtDate; the API has no id to break ties with). Files inserted
 * in the same millisecond, as the files of a folder upload are, would make
 * the next page skip those that share the date of the last one shown, so
 * every new file gets an upload date distinct from the previous one.
 *
 * The clock is stopped during the upload, so all of its files are inserted
 * "at the same time".
 */
const harness = require("../utils/harness");

let ctx;
let user;

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser();
});

afterEach(() => {
  jest.useRealTimers();
});

/** Fakes Date only, frozen at nowMs (timers and I/O stay real). */
const freezeDate = (nowMs) => {
  jest.useFakeTimers({
    now: nowMs,
    advanceTimers: false,
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
};

/** Every page of the folder's listing, as the client requests them. */
const allPages = async (folderID, sortBy, limit) => {
  const seen = [];
  let cursor;
  for (let page = 0; page < 50; page++) {
    const url =
      `/file-service/list?parent=${folderID}&limit=${limit}&sortBy=${sortBy}` +
      (cursor ? `&startAtDate=${encodeURIComponent(cursor)}&startAtName=x&startAt=true` : "");
    const res = await harness.request().get(url).set("Cookie", user.cookie);
    expect(res.status).toBe(200);
    if (!res.body.length) break;
    seen.push(...res.body.map((f) => f.filename));
    cursor = res.body[res.body.length - 1].uploadDate;
  }
  return seen;
};

test("every file of a folder upload is reached page by page, in both date orders", async () => {
  const names = Array.from({ length: 30 }, (_, i) => `f${String(i).padStart(2, "0")}.txt`);
  freezeDate(Date.now() + 1000);
  const upload = await harness.uploadFolder(
    user.cookie,
    names.map((name) => ({ path: `Batch/${name}`, data: Buffer.from(name) }))
  );
  jest.useRealTimers();
  expect(upload.status).toBe(200);

  const folder = await ctx.db.findFolder({ owner: user.id, name: "Batch" });
  const [{ distinct }] = await ctx.db.query(
    "SELECT count(DISTINCT upload_date)::int AS distinct FROM files WHERE owner_id = $1",
    [user.id]
  );
  expect(distinct).toBe(names.length);

  const newestFirst = await allPages(folder._id, "date_desc", 7);
  expect(newestFirst).toHaveLength(names.length);
  expect([...newestFirst].sort()).toEqual(names);
  const oldestFirst = await allPages(folder._id, "date_asc", 7);
  expect(oldestFirst).toEqual([...newestFirst].reverse());
});
