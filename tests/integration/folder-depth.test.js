/**
 * Deep folder trees.
 *
 * - The ancestry of a folder (parentList) is derived from parent links;
 *   deriving it for every folder of a deep subtree (trash, restore, delete,
 *   zip download) must cost about the size of the subtree, not its depth
 *   cubed: a chain 1000 folders deep, as data imported from 4.x may hold,
 *   is trashed, restored, downloaded and deleted in well under a second of
 *   database time.
 * - Parent links that loop (damaged data) do not hang reads.
 * - New folders can be nested at most MAX_FOLDER_DEPTH (100) levels deep:
 *   creating, moving or uploading a folder below that is refused with 400.
 *   Deeper existing trees keep working and may be moved higher up.
 */
const crypto = require("crypto");
const harness = require("../utils/harness");

const { request, createFolder, uploadFolder } = harness;
const { MAX_FOLDER_DEPTH, chainsFromParents } = harness.distRequire("db/postgres/folderDB");

let ctx;
let user;

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser();
});

const newId = () => crypto.randomBytes(12).toString("hex");
const get = (url) => request().get(url).set("Cookie", user.cookie);
const patch = (url, body) => request().patch(url).set("Cookie", user.cookie).send(body);
const del = (url, body) => request().delete(url).set("Cookie", user.cookie).send(body);

/**
 * A chain of `depth` folders written directly into the database (as an
 * import would), below `parent` (null = the root). Returns the ids, top
 * first.
 */
const insertChain = async (depth, parent = null) => {
  const ids = Array.from({ length: depth }, newId);
  await ctx.db.query(
    `INSERT INTO folders (id, owner_id, parent_id, name, created_at, updated_at)
     SELECT v.id, $1, NULL, 'level ' || v.n, now(), now()
       FROM unnest($2::text[]) WITH ORDINALITY AS v (id, n)`,
    [user.id, ids]
  );
  await ctx.db.query(
    `UPDATE folders f SET parent_id = v.parent
       FROM unnest($1::text[], $2::text[]) AS v (id, parent) WHERE f.id = v.id`,
    [ids, [parent, ...ids.slice(0, -1)]]
  );
  return ids;
};

const timed = async (send) => {
  const start = Date.now();
  const res = await send();
  return { res, ms: Date.now() - start };
};

describe("a chain 1000 folders deep", () => {
  const DEPTH = 1000;
  let ids;

  beforeAll(async () => {
    ids = await insertChain(DEPTH);
    const fileRes = await harness.uploadFile(user.cookie, {
      name: "bottom.txt",
      data: Buffer.from("at the bottom"),
      parent: ids[DEPTH - 1],
    });
    expect(fileRes.status).toBe(200);
  });

  test("reads give the full ancestry", async () => {
    const info = await get(`/folder-service/info/${ids[DEPTH - 1]}`);
    expect(info.status).toBe(200);
    expect(info.body.parentList).toEqual(["/", ...ids.slice(0, -1)]);
    const files = await get(`/file-service/list?parent=${ids[DEPTH - 1]}`);
    expect(files.body.map((f) => f.metadata.parentList)).toEqual([["/", ...ids].join(",")]);
  });

  test("trash, restore, zip download and delete each take well under a second", async () => {
    const trash = await timed(() => patch("/folder-service/trash", { id: ids[0] }));
    expect(trash.res.status).toBe(200);
    expect(await ctx.db.countFolders({ owner: user.id, trashed: true })).toBe(DEPTH);

    const listed = await get("/folder-service/list?parent=/&trashMode=true");
    expect(listed.body.map((f) => f._id)).toEqual([ids[0]]);

    const restore = await timed(() => patch("/folder-service/restore", { id: ids[0] }));
    expect(restore.res.status).toBe(200);
    expect(await ctx.db.countFolders({ owner: user.id, trashed: true })).toBe(0);

    const zip = await timed(() =>
      harness.getBinary(`/folder-service/download-zip?folderIDs[]=${ids[0]}`, user.cookie)
    );
    expect(zip.res.status).toBe(200);
    expect(zip.res.body.includes(Buffer.from("bottom.txt"))).toBe(true);

    const remove = await timed(() => del("/folder-service/remove", { id: ids[0] }));
    expect(remove.res.status).toBe(200);
    expect(await ctx.db.countFolders({ owner: user.id })).toBe(0);
    expect(await ctx.db.countFiles({ owner: user.id })).toBe(0);

    // Each took minutes when the ancestry query was cubic in the depth.
    for (const { ms } of [trash, restore, zip, remove]) expect(ms).toBeLessThan(5000);
  }, 120000);
});

describe("parent links that loop", () => {
  let a;
  let b;

  beforeAll(async () => {
    [a, b] = await insertChain(2);
    // a's parent is b and b's parent is a: no path to the root.
    await ctx.db.query("UPDATE folders SET parent_id = $2 WHERE id = $1", [a, b]);
  });

  afterAll(async () => {
    await ctx.db.query("UPDATE folders SET parent_id = NULL WHERE id = ANY($1::text[])", [[a, b]]);
  });

  test("reads answer instead of hanging", async () => {
    const info = await get(`/folder-service/info/${a}`);
    expect(info.status).toBe(200);
    expect(info.body.parentList).toEqual(["/", a, b]);
    const children = await get(`/folder-service/list?parent=${b}`);
    expect(children.status).toBe(200);
    expect(children.body.map((f) => f._id)).toEqual([a]);
    const moveList = await get(`/folder-service/move-folder-list?parent=${a}`);
    expect(moveList.status).toBe(200);
  });

  test("chains end where they would revisit a folder, for every start", () => {
    const parentOf = new Map([
      ["a", "b"],
      ["b", "a"],
      ["c", "a"],
      ["d", null],
      ["e", "d"],
    ]);
    const chains = chainsFromParents(parentOf, ["a", "b", "c", "e", "missing"]);
    expect(chains.get("a")).toEqual(["b", "a"]);
    expect(chains.get("b")).toEqual(["a", "b"]);
    expect(chains.get("c")).toEqual(["b", "a", "c"]);
    expect(chains.get("e")).toEqual(["d", "e"]);
    expect(chains.has("missing")).toBe(false);
  });
});

describe(`folders are nested at most ${MAX_FOLDER_DEPTH} levels deep`, () => {
  const depthError = `Folders cannot be nested more than ${MAX_FOLDER_DEPTH} levels deep`;
  let chain;

  beforeAll(async () => {
    // Levels 1 .. MAX - 1.
    chain = await insertChain(MAX_FOLDER_DEPTH - 1);
  });

  test("a folder can be created at the deepest level, not below it", async () => {
    const deepest = await request()
      .post("/folder-service/create")
      .set("Cookie", user.cookie)
      .send({ name: "deepest", parent: chain[chain.length - 1] });
    expect(deepest.status).toBe(201);
    expect(deepest.body.parentList).toHaveLength(MAX_FOLDER_DEPTH);

    const below = await request()
      .post("/folder-service/create")
      .set("Cookie", user.cookie)
      .send({ name: "too deep", parent: deepest.body._id });
    expect(below.status).toBe(400);
    expect(below.text).toBe(depthError);
    expect(await ctx.db.findFolder({ owner: user.id, name: "too deep" })).toBeNull();
  });

  test("a move that would put folders below the deepest level is refused", async () => {
    const top = await createFolder(user.cookie, "two levels");
    await createFolder(user.cookie, "second level", top._id);

    // Into level MAX - 1: its sub-folder would be at MAX + 1.
    const refused = await patch("/folder-service/move", { id: top._id, parentID: chain[chain.length - 1] });
    expect(refused.status).toBe(400);
    expect(refused.text).toBe(depthError);
    expect((await ctx.db.folder(top._id)).parent).toBe("/");

    const refusedMulti = await patch("/file-service/move-multi", {
      items: [{ type: "folder", id: top._id }],
      parentID: chain[chain.length - 1],
    });
    expect(refusedMulti.status).toBe(400);
    expect((await ctx.db.folder(top._id)).parent).toBe("/");

    // Into level MAX - 2: the sub-folder ends exactly at MAX.
    const allowed = await patch("/folder-service/move", { id: top._id, parentID: chain[chain.length - 2] });
    expect(allowed.status).toBe(200);
    expect((await ctx.db.folder(top._id)).parent).toBe(chain[chain.length - 2]);
  });

  test("a deeper existing tree can still be moved higher up", async () => {
    const deep = await insertChain(MAX_FOLDER_DEPTH + 20);
    const holder = await createFolder(user.cookie, "holder");
    // Below a folder at level 1: every folder moves one level down.
    const deeper = await patch("/folder-service/move", { id: deep[0], parentID: holder._id });
    expect(deeper.status).toBe(400);
    // Within the same level, or up: allowed.
    const created = await createFolder(user.cookie, "sibling level");
    expect((await patch("/folder-service/move", { id: deep[1], parentID: created._id })).status).toBe(200);
    expect((await patch("/folder-service/move", { id: deep[1], parentID: "/" })).status).toBe(200);
    expect((await get(`/folder-service/info/${deep[deep.length - 1]}`)).body.parentList).toHaveLength(
      MAX_FOLDER_DEPTH + 19
    );
  });

  test("a folder upload that would reach below the deepest level is refused and keeps nothing", async () => {
    const storedBefore = harness.storedFileNames();
    const foldersBefore = await ctx.db.countFolders({ owner: user.id });
    // The uploaded root folder lands at level MAX; "sub" would be MAX + 1.
    const refused = await uploadFolder(
      user.cookie,
      [
        { path: "Upload/top.txt", data: Buffer.from("top") },
        { path: "Upload/sub/inner.txt", data: Buffer.from("inner") },
      ],
      chain[chain.length - 1]
    );
    expect(refused.status).toBe(400);
    expect(refused.text).toBe(depthError);
    expect(harness.storedFileNames()).toEqual(storedBefore);
    expect(await ctx.db.countFolders({ owner: user.id })).toBe(foldersBefore);

    // Without the sub-folder it fits.
    const allowed = await uploadFolder(
      user.cookie,
      [{ path: "Upload/top.txt", data: Buffer.from("top") }],
      chain[chain.length - 1]
    );
    expect(allowed.status).toBe(200);
  });
});
