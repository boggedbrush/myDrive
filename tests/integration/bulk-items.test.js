/**
 * The *-multi endpoints with 500 items sent the way the web app sends them:
 * only each item's type and id (no file or folder objects; the server reads
 * the tree from the database), in any order, including folders listed
 * before their own parents and items listed together with a folder above
 * them. With the file and folder objects attached, as the web app sent
 * them before, a selection of a few hundred items exceeded the 100kb JSON
 * body limit.
 */
const harness = require("../utils/harness");

const { request, uploadFolder, createFolder } = harness;
let ctx;
let user;

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser({ email: "bulk@example.com" });
});

const send = (method, url, body) =>
  request()[method](url).set("Cookie", user.cookie).send(body);

const rowsOf = async (rootName) => {
  const root = await ctx.collections.folders.findOne({ owner: user.id, name: rootName });
  const rootID = root._id.toString();
  const folders = await ctx.collections.folders.find({ owner: user.id, parentList: rootID }).toArray();
  const files = await ctx.collections.files.find({ "metadata.owner": user.id, "metadata.parentList": { $regex: rootID } }).toArray();
  return { root, folders: [root, ...folders], files };
};

/** Deepest folders first, then files: the order least convenient for the server. */
const deepFirstItems = ({ folders, files }) => [
  ...[...folders]
    .sort((a, b) => b.parentList.length - a.parentList.length)
    .map((f) => ({ type: "folder", id: f._id.toString() })),
  ...files.map((f) => ({ type: "file", id: f._id.toString() })),
];

test("trash, restore and delete 500 nested items given by type and id only", async () => {
  // 1 root, 7 folders below it, 7 below those: 15 folders and 485 files.
  const entries = [];
  for (let i = 0; i < 485; i++) {
    const a = i % 8;
    const b = Math.floor(i / 8) % 2;
    const dir = a === 0 ? "Bulk" : b === 0 ? `Bulk/a${a}` : `Bulk/a${a}/b${a}`;
    entries.push({ path: `${dir}/f${i}.txt`, data: Buffer.from(`file ${i}`) });
  }
  const up = await uploadFolder(user.cookie, entries);
  expect(up.status).toBe(200);

  const tree = await rowsOf("Bulk");
  expect(tree.folders).toHaveLength(15);
  expect(tree.files).toHaveLength(485);
  const items = deepFirstItems(tree);
  expect(items).toHaveLength(500);
  // Small enough for the JSON body limit (100kb) with room to spare.
  expect(Buffer.byteLength(JSON.stringify({ items }))).toBeLessThan(50 * 1024);

  const trashed = await send("patch", "/file-service/trash-multi", { items });
  expect(trashed.status).toBe(200);
  let now = await rowsOf("Bulk");
  expect(now.folders.every((f) => f.trashed === true)).toBe(true);
  expect(now.files.every((f) => f.metadata.trashed === true)).toBe(true);

  const restored = await send("patch", "/file-service/restore-multi", { items });
  expect(restored.status).toBe(200);
  now = await rowsOf("Bulk");
  expect(now.folders.filter((f) => f.trashed)).toEqual([]);
  expect(now.files.filter((f) => f.metadata.trashed)).toEqual([]);
  // Every item is back in its place.
  const parentOf = new Map(tree.files.map((f) => [f._id.toString(), f.metadata.parent]));
  expect(now.files.every((f) => parentOf.get(f._id.toString()) === f.metadata.parent)).toBe(true);

  expect((await send("patch", "/file-service/trash-multi", { items })).status).toBe(200);
  const stored = harness.storedFileNames().length;
  const removed = await send("delete", "/file-service/remove-multi", { items });
  expect(removed.status).toBe(200);
  expect(await ctx.collections.folders.countDocuments({ owner: user.id, name: { $in: ["Bulk", "a1", "b1"] } })).toBe(0);
  expect(await ctx.collections.files.countDocuments({ _id: { $in: tree.files.map((f) => f._id) } })).toBe(0);
  expect(harness.storedFileNames().length).toBeLessThanOrEqual(stored - 485);
});

test("move 500 items given by type and id only", async () => {
  const dest = await createFolder(user.cookie, "Dest");
  const entries = [];
  for (let i = 0; i < 480; i++) {
    entries.push({ path: `Src/f${i}.txt`, data: Buffer.from(`m ${i}`) });
  }
  expect((await uploadFolder(user.cookie, entries)).status).toBe(200);
  const src = await ctx.collections.folders.findOne({ owner: user.id, name: "Src" });
  const folders = [];
  for (let i = 0; i < 20; i++) folders.push(await createFolder(user.cookie, `d${i}`, src._id.toString()));
  const files = await ctx.collections.files.find({ "metadata.owner": user.id, "metadata.parent": src._id.toString() }).toArray();
  const items = [
    ...folders.map((f) => ({ type: "folder", id: f._id })),
    ...files.map((f) => ({ type: "file", id: f._id.toString() })),
  ];
  expect(items).toHaveLength(500);

  const res = await send("patch", "/file-service/move-multi", { items, parentID: dest._id });
  expect(res.status).toBe(200);
  expect(await ctx.collections.files.countDocuments({ "metadata.parent": dest._id })).toBe(480);
  expect(await ctx.collections.folders.countDocuments({ parent: dest._id })).toBe(20);
  const moved = await ctx.collections.files.findOne({ "metadata.parent": dest._id });
  expect(moved.metadata.parentList).toBe(["/", dest._id].join(","));
});

test("500 items with their file objects attached (what the web app sent before) exceed the JSON body limit", async () => {
  await harness.uploadFile(user.cookie, { name: "sample.txt", data: Buffer.from("sample") });
  const list = await request().get("/file-service/list").set("Cookie", user.cookie);
  expect(list.status).toBe(200);
  const sample = list.body[0];
  expect(sample).toBeDefined();
  const items = Array.from({ length: 500 }, () => ({ type: "file", id: sample._id, file: sample, folder: null }));
  const res = await send("patch", "/file-service/trash-multi", { items });
  expect(res.status).toBe(413);
  const row = await ctx.collections.files.findOne({ _id: new ctx.mongoose.Types.ObjectId(sample._id) });
  expect(row.metadata.trashed).toBeFalsy();
});
