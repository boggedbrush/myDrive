/**
 * Lifecycle and data integrity: trash, restore, move and permanent delete
 * for files and folders (single and multi), on nested trees, with their
 * database rows and their stored blobs.
 *
 * Every test builds its own user and tree, so tests do not depend on each
 * other.
 *
 * Trash model: a trashed item keeps its place in the tree (parent and
 * parentList), so restore can put it back. An item trashed directly has
 * trashedAt and no trashedWith; an item that went to the trash along with
 * a folder has trashedWith = that folder's id. Rows trashed by myDrive 4.0.x
 * have neither and were re-rooted.
 */
const fs = require("fs");
const harness = require("../utils/harness");

const { request, uploadFile, createFolder } = harness;
let ctx;

beforeAll(async () => {
  ctx = await harness.startApp();
});

const oid = (id) => new ctx.mongoose.Types.ObjectId(String(id));
const fileRow = (id) => ctx.collections.files.findOne({ _id: oid(id) });
const folderRow = (id) => ctx.collections.folders.findOne({ _id: oid(id) });
const blobExists = (doc) => fs.existsSync(harness.storedPathFor(doc));

/**
 * Builds, for a fresh user:
 *   /root.txt
 *   /R/r.txt
 *   /R/A/a.txt
 *   /R/A/B/b.txt
 *   /R/A/B/C/c.txt
 *   /Other/            (empty)
 */
const buildTree = async () => {
  const user = await harness.createUser();
  const R = await createFolder(user.cookie, "R");
  const A = await createFolder(user.cookie, "A", R._id);
  const B = await createFolder(user.cookie, "B", A._id);
  const C = await createFolder(user.cookie, "C", B._id);
  const Other = await createFolder(user.cookie, "Other");
  const put = async (name, parent) => {
    const res = await uploadFile(user.cookie, { name, data: Buffer.from(`content of ${name}`), parent });
    expect(res.status).toBe(200);
    return fileRow(res.body._id);
  };
  const files = {
    root: await put("root.txt", "/"),
    r: await put("r.txt", R._id),
    a: await put("a.txt", A._id),
    b: await put("b.txt", B._id),
    c: await put("c.txt", C._id),
  };
  return { user, folders: { R, A, B, C, Other }, files };
};

const patch = (cookie, url, body) => request().patch(url).set("Cookie", cookie).send(body);
const del = (cookie, url, body) => request().delete(url).set("Cookie", cookie).send(body);

const listNames = async (cookie, query) => {
  const files = await request().get(`/file-service/list?${query}`).set("Cookie", cookie);
  const folders = await request().get(`/folder-service/list?${query}`).set("Cookie", cookie);
  expect(files.status).toBe(200);
  expect(folders.status).toBe(200);
  return {
    files: files.body.map((f) => f.filename).sort(),
    folders: folders.body.map((f) => f.name).sort(),
  };
};

describe("tree construction", () => {
  test("parent and parentList are recorded at every level", async () => {
    const { folders, files } = await buildTree();
    const { R, A, B, C } = folders;
    expect((await folderRow(C._id)).parentList).toEqual(["/", R._id, A._id, B._id]);
    expect(files.c.metadata.parent).toBe(C._id);
    expect(files.c.metadata.parentList).toBe(["/", R._id, A._id, B._id, C._id].join(","));
    expect(files.r.metadata.parentList).toBe(`/,${R._id}`);
  });
});

describe("files: trash, restore, move, delete", () => {
  test("trash and restore a file at the root", async () => {
    const { user, files } = await buildTree();
    const trash = await patch(user.cookie, "/file-service/trash", { id: files.root._id });
    expect(trash.status).toBe(200);
    expect(trash.body.metadata.trashed).toBe(true);
    expect((await listNames(user.cookie, "parent=/")).files).toEqual([]);
    expect((await listNames(user.cookie, "parent=/&trashMode=true")).files).toEqual(["root.txt"]);

    const restore = await patch(user.cookie, "/file-service/restore", { id: files.root._id });
    expect(restore.status).toBe(200);
    expect((await fileRow(files.root._id)).metadata.trashed).toBeNull();
    expect((await listNames(user.cookie, "parent=/")).files).toEqual(["root.txt"]);
  });

  test("a restored file returns to its original folder", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.b._id });
    await patch(user.cookie, "/file-service/restore", { id: files.b._id });
    const row = await fileRow(files.b._id);
    expect(row.metadata.parent).toBe(folders.B._id);
    expect(row.metadata.parentList).toBe(files.b.metadata.parentList);
  });

  test("a trashed file keeps its location, is listed at the top of the trash, and is restored in place", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.b._id });
    let row = await fileRow(files.b._id);
    expect(row.metadata.trashed).toBe(true);
    expect(row.metadata.trashedAt).toBeInstanceOf(Date);
    expect(row.metadata.trashedWith).toBeUndefined();
    expect(row.metadata.parent).toBe(folders.B._id);
    expect(row.metadata.parentList).toBe(files.b.metadata.parentList);
    expect((await listNames(user.cookie, "parent=/&trashMode=true")).files).toEqual(["b.txt"]);
    expect((await listNames(user.cookie, `parent=${folders.B._id}`)).files).toEqual([]);

    const restore = await patch(user.cookie, "/file-service/restore", { id: files.b._id });
    expect(restore.status).toBe(200);
    expect(restore.body.metadata.parent).toBe(folders.B._id);
    row = await fileRow(files.b._id);
    expect(row.metadata.trashed).toBeNull();
    expect(row.metadata.trashedAt).toBeUndefined();
    expect((await listNames(user.cookie, `parent=${folders.B._id}`)).files).toEqual(["b.txt"]);
    expect((await listNames(user.cookie, "parent=/&trashMode=true")).files).toEqual([]);
  });

  test("a file whose folder was deleted meanwhile is restored to the root", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.c._id });
    expect((await del(user.cookie, "/folder-service/remove", { id: folders.C._id })).status).toBe(200);
    // Separately trashed, so it outlives the folder delete.
    expect(await fileRow(files.c._id)).not.toBeNull();
    const res = await patch(user.cookie, "/file-service/restore-multi", { items: [{ type: "file", id: files.c._id }] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [{ id: String(files.c._id), type: "file", parent: "/", parentName: null }] });
    const row = await fileRow(files.c._id);
    expect(row.metadata.parent).toBe("/");
    expect(row.metadata.parentList).toBe("/");
    expect((await listNames(user.cookie, "parent=/")).files).toEqual(["c.txt", "root.txt"]);
  });

  test("a file whose folder is itself in the trash is restored to the root", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.b._id });
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    const res = await patch(user.cookie, "/file-service/restore-multi", { items: [{ type: "file", id: files.b._id }] });
    expect(res.body.items).toEqual([{ id: String(files.b._id), type: "file", parent: "/", parentName: null }]);
    expect((await fileRow(files.b._id)).metadata.parentList).toBe("/");
    // A and the rest of its subtree stay in the trash.
    expect((await fileRow(files.c._id)).metadata.trashed).toBe(true);
    expect((await folderRow(folders.A._id)).trashed).toBe(true);
  });

  test("restore-multi reports where each item went back to", async () => {
    const { user, folders, files } = await buildTree();
    const items = [
      { type: "file", id: files.root._id },
      { type: "file", id: files.b._id },
      { type: "folder", id: folders.C._id },
    ];
    await patch(user.cookie, "/file-service/trash-multi", { items });
    const res = await patch(user.cookie, "/file-service/restore-multi", { items });
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      { id: folders.C._id, type: "folder", parent: folders.B._id, parentName: "B" },
      { id: String(files.root._id), type: "file", parent: "/", parentName: null },
      { id: String(files.b._id), type: "file", parent: folders.B._id, parentName: "B" },
    ]);
    expect((await listNames(user.cookie, `parent=${folders.B._id}`))).toEqual({ files: ["b.txt"], folders: ["C"] });
    expect((await fileRow(files.c._id)).metadata.trashed).toBeNull();
  });

  test("trashing a file twice keeps its first trash date", async () => {
    const { user, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.a._id });
    const first = (await fileRow(files.a._id)).metadata.trashedAt;
    const again = await patch(user.cookie, "/file-service/trash", { id: files.a._id });
    expect(again.status).toBe(200);
    expect((await fileRow(files.a._id)).metadata.trashedAt).toEqual(first);
  });

  test("files cannot be moved into a folder in the trash", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.Other._id });
    const res = await patch(user.cookie, "/file-service/move", { id: files.root._id, parentID: folders.Other._id });
    expect(res.status).toBe(400);
    expect(res.text).toBe("Cannot move items into a folder in the trash");
    expect((await fileRow(files.root._id)).metadata.parent).toBe("/");
  });

  test("uploads and new folders into a folder in the trash are refused", async () => {
    const { user, folders } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.Other._id });
    const up = await uploadFile(user.cookie, { name: "late.txt", data: Buffer.from("late"), parent: folders.Other._id });
    expect(up.status).toBe(400);
    expect(await ctx.collections.files.countDocuments({ filename: "late.txt", "metadata.owner": user.id })).toBe(0);
    const mk = await request()
      .post("/folder-service/create")
      .set("Cookie", user.cookie)
      .send({ name: "late", parent: folders.Other._id });
    expect(mk.status).toBe(400);
    const missing = await request()
      .post("/folder-service/create")
      .set("Cookie", user.cookie)
      .send({ name: "late", parent: "5f7e5d8d1f962d5a0f5e8a9e" });
    expect(missing.status).toBe(404);
  });

  test("trash-multi and restore-multi on files", async () => {
    const { user, files } = await buildTree();
    const items = [
      { type: "file", id: files.root._id },
      { type: "quick-item", id: files.r._id },
    ];
    expect((await patch(user.cookie, "/file-service/trash-multi", { items })).status).toBe(200);
    expect((await fileRow(files.root._id)).metadata.trashed).toBe(true);
    expect((await fileRow(files.r._id)).metadata.trashed).toBe(true);
    expect((await patch(user.cookie, "/file-service/restore-multi", { items })).status).toBe(200);
    expect((await fileRow(files.root._id)).metadata.trashed).toBeNull();
    expect((await fileRow(files.r._id)).metadata.trashed).toBeNull();
  });

  test("move a file into a nested folder and back to the root", async () => {
    const { user, folders, files } = await buildTree();
    const { R, A, B } = folders;
    const move = await patch(user.cookie, "/file-service/move", { id: files.root._id, parentID: B._id });
    expect(move.status).toBe(200);
    let row = await fileRow(files.root._id);
    expect(row.metadata.parent).toBe(B._id);
    expect(row.metadata.parentList).toBe(`/,${R._id},${A._id},${B._id}`);
    await patch(user.cookie, "/file-service/move", { id: files.root._id, parentID: "/" });
    row = await fileRow(files.root._id);
    expect(row.metadata.parent).toBe("/");
    expect(row.metadata.parentList).toBe("/");
  });

  test("move-multi moves files and folders", async () => {
    const { user, folders, files } = await buildTree();
    const res = await patch(user.cookie, "/file-service/move-multi", {
      items: [
        { type: "file", id: files.root._id },
        { type: "folder", id: folders.C._id, folder: { parentList: ["/", "x", "y", "z"] } },
      ],
      parentID: folders.Other._id,
    });
    expect(res.status).toBe(200);
    expect((await fileRow(files.root._id)).metadata.parent).toBe(folders.Other._id);
    const c = await folderRow(folders.C._id);
    expect(c.parent).toBe(folders.Other._id);
    expect(c.parentList).toEqual(["/", folders.Other._id]);
    expect((await fileRow(files.c._id)).metadata.parentList).toBe(`/,${folders.Other._id},${folders.C._id}`);
  });

  test("moving a file to a folder that does not exist is a 404 and changes nothing", async () => {
    const { user, files } = await buildTree();
    const res = await patch(user.cookie, "/file-service/move", { id: files.root._id, parentID: "5f7e5d8d1f962d5a0f5e8a9e" });
    expect(res.status).toBe(404);
    expect((await fileRow(files.root._id)).metadata.parent).toBe("/");
  });

  test("delete a file removes its row and its blob", async () => {
    const { user, files } = await buildTree();
    expect(blobExists(files.a)).toBe(true);
    const res = await del(user.cookie, "/file-service/remove", { id: files.a._id });
    expect(res.status).toBe(200);
    expect(await fileRow(files.a._id)).toBeNull();
    expect(blobExists(files.a)).toBe(false);
  });

  test("remove-multi deletes files and folders", async () => {
    const { user, folders, files } = await buildTree();
    const res = await del(user.cookie, "/file-service/remove-multi", {
      items: [
        { type: "file", id: files.root._id },
        { type: "folder", id: folders.Other._id, folder: { parentList: ["/"] } },
      ],
    });
    expect(res.status).toBe(200);
    expect(await fileRow(files.root._id)).toBeNull();
    expect(blobExists(files.root)).toBe(false);
    expect(await folderRow(folders.Other._id)).toBeNull();
  });

  test("a user cannot trash, move or delete another user's file", async () => {
    const { files } = await buildTree();
    const intruder = await harness.createUser();
    expect((await patch(intruder.cookie, "/file-service/trash", { id: files.root._id })).status).toBe(404);
    expect((await patch(intruder.cookie, "/file-service/move", { id: files.root._id, parentID: "/" })).status).toBe(404);
    expect((await del(intruder.cookie, "/file-service/remove", { id: files.root._id })).status).toBe(404);
    expect(blobExists(files.root)).toBe(true);
    expect((await fileRow(files.root._id)).metadata.trashed).toBeUndefined();
  });

  test("a file whose blob is missing can still be deleted", async () => {
    const { user, files } = await buildTree();
    fs.rmSync(harness.storedPathFor(files.root));
    const res = await del(user.cookie, "/file-service/remove", { id: files.root._id });
    expect(res.status).toBe(200);
    expect(await fileRow(files.root._id)).toBeNull();
  });

  test("a blob that cannot be removed fails the delete with a 500 and keeps the row", async () => {
    const { user, files } = await buildTree();
    const blob = harness.storedPathFor(files.root);
    // A directory in place of the blob: unlink fails with something other
    // than "not found".
    fs.rmSync(blob);
    fs.mkdirSync(blob);
    try {
      const res = await del(user.cookie, "/file-service/remove", { id: files.root._id });
      expect(res.status).toBe(500);
      expect(await fileRow(files.root._id)).not.toBeNull();
    } finally {
      fs.rmSync(blob, { recursive: true });
    }
  });

  test("remove-multi reports a partial failure, deletes the rest and keeps the folders of the failed file", async () => {
    const { user, folders, files } = await buildTree();
    const blob = harness.storedPathFor(files.b);
    fs.rmSync(blob);
    fs.mkdirSync(blob);
    try {
      const res = await del(user.cookie, "/file-service/remove-multi", {
        items: [
          { type: "file", id: files.root._id },
          { type: "folder", id: folders.R._id },
        ],
      });
      expect(res.status).toBe(500);
      expect(res.text).toBe("1 of 2 items could not be deleted");
      expect(await fileRow(files.root._id)).toBeNull();
      for (const k of ["r", "a", "c"]) expect(await fileRow(files[k]._id)).toBeNull();
      expect(await fileRow(files.b._id)).not.toBeNull();
      // b.txt stays reachable: its ancestors stay, the folder below it goes.
      for (const f of ["R", "A", "B"]) expect(await folderRow(folders[f]._id)).not.toBeNull();
      expect(await folderRow(folders.C._id)).toBeNull();
    } finally {
      fs.rmSync(blob, { recursive: true });
    }
  });

  test("remove-multi of items that no longer exist is a 404; a mix with existing ones succeeds", async () => {
    const { user, files } = await buildTree();
    const gone = "5f7e5d8d1f962d5a0f5e8a9e";
    const none = await del(user.cookie, "/file-service/remove-multi", { items: [{ type: "file", id: gone }] });
    expect(none.status).toBe(404);
    const mixed = await del(user.cookie, "/file-service/remove-multi", {
      items: [
        { type: "file", id: gone },
        { type: "file", id: files.root._id },
      ],
    });
    expect(mixed.status).toBe(200);
    expect(await fileRow(files.root._id)).toBeNull();
  });

  describe("file whose thumbnail document is missing", () => {
    const setup = async () => {
      const user = await harness.createUser();
      const sharp = require("sharp");
      const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#123456" } }).png().toBuffer();
      const up = await uploadFile(user.cookie, { name: "img.png", data: png });
      const doc = await harness.waitFor(async () => {
        const d = await fileRow(up.body._id);
        return d.metadata.hasThumbnail ? d : null;
      });
      await ctx.collections.thumbnails.deleteOne({ _id: oid(doc.metadata.thumbnailID) });
      return { user, doc };
    };

    test("can still be deleted", async () => {
      const { user, doc } = await setup();
      const res = await del(user.cookie, "/file-service/remove", { id: doc._id.toString() });
      expect(res.status).toBe(200);
      expect(await fileRow(doc._id)).toBeNull();
      expect(blobExists(doc)).toBe(false);
    });
  });
});

describe("folders: trash and restore", () => {
  test("trashing a root-level folder trashes its whole subtree, restore brings it all back", async () => {
    const { user, folders, files } = await buildTree();
    const { R, A, B, C } = folders;
    expect((await patch(user.cookie, "/folder-service/trash", { id: R._id })).status).toBe(200);
    for (const f of [R, A, B, C]) expect((await folderRow(f._id)).trashed).toBe(true);
    for (const k of ["r", "a", "b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashed).toBe(true);
    expect((await fileRow(files.root._id)).metadata.trashed).toBeUndefined();

    const trash = await listNames(user.cookie, "parent=/&trashMode=true");
    expect(trash).toEqual({ files: [], folders: ["R"] });
    const insideTrash = await listNames(user.cookie, `parent=${A._id}&trashMode=true`);
    expect(insideTrash).toEqual({ files: ["a.txt"], folders: ["B"] });

    expect((await patch(user.cookie, "/folder-service/restore", { id: R._id })).status).toBe(200);
    for (const f of [R, A, B, C]) expect((await folderRow(f._id)).trashed).toBeNull();
    for (const k of ["r", "a", "b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashed).toBeNull();
    expect((await folderRow(A._id)).parentList).toEqual(["/", R._id]);
  });

  test("trashing a nested folder trashes the files in its subtree", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    for (const k of ["a", "b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashed).toBe(true);
  });

  test("a restored nested folder returns under its original parent", async () => {
    const { user, folders } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    await patch(user.cookie, "/folder-service/restore", { id: folders.A._id });
    const a = await folderRow(folders.A._id);
    expect(a.parent).toBe(folders.R._id);
    expect(a.parentList).toEqual(["/", folders.R._id]);
  });

  test("trashing a nested folder keeps it in place and hides its subtree from listings and search", async () => {
    const { user, folders, files } = await buildTree();
    const { R, A, B, C } = folders;
    expect((await patch(user.cookie, "/folder-service/trash", { id: A._id })).status).toBe(200);

    const a = await folderRow(A._id);
    expect(a.trashed).toBe(true);
    expect(a.trashedAt).toBeInstanceOf(Date);
    expect(a.trashedWith).toBeUndefined();
    expect(a.parent).toBe(R._id);
    expect(a.parentList).toEqual(["/", R._id]);
    for (const f of [B, C]) {
      const row = await folderRow(f._id);
      expect(row.trashed).toBe(true);
      expect(row.trashedWith).toBe(A._id);
    }
    expect((await folderRow(B._id)).parentList).toEqual(["/", R._id, A._id]);
    expect((await folderRow(R._id)).trashed).toBeUndefined();
    for (const k of ["a", "b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashedWith).toBe(A._id);

    const search = await request().get("/file-service/list?search=.txt").set("Cookie", user.cookie);
    expect(search.body.map((f) => f.filename).sort()).toEqual(["r.txt", "root.txt"]);
    const quick = await request().get("/file-service/quick-list").set("Cookie", user.cookie);
    expect(quick.body.map((f) => f.filename).sort()).toEqual(["r.txt", "root.txt"]);
    expect((await listNames(user.cookie, `parent=${R._id}`))).toEqual({ files: ["r.txt"], folders: [] });

    expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({ files: [], folders: ["A"] });
    expect(await listNames(user.cookie, `parent=${A._id}&trashMode=true`)).toEqual({ files: ["a.txt"], folders: ["B"] });

    const restore = await patch(user.cookie, "/folder-service/restore", { id: A._id });
    expect(restore.status).toBe(200);
    expect(restore.body.parent).toBe(R._id);
    for (const f of [A, B, C]) {
      const row = await folderRow(f._id);
      expect(row.trashed).toBeNull();
      expect(row.trashedAt).toBeUndefined();
      expect(row.trashedWith).toBeUndefined();
    }
    for (const k of ["a", "b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashed).toBeNull();
    expect((await listNames(user.cookie, "parent=/")).folders).toEqual(["Other", "R"]);
    expect((await listNames(user.cookie, `parent=${R._id}`)).folders).toEqual(["A"]);
    expect((await listNames(user.cookie, `parent=${C._id}`)).files).toEqual(["c.txt"]);
  });

  test("items trashed separately before their folder stay separate trash items", async () => {
    const { user, folders, files } = await buildTree();
    const { A, B } = folders;
    await patch(user.cookie, "/file-service/trash", { id: files.b._id });
    await patch(user.cookie, "/folder-service/trash", { id: folders.C._id });
    await patch(user.cookie, "/folder-service/trash", { id: A._id });

    // Each item is listed once, at the top level of what was trashed.
    expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({ files: ["b.txt"], folders: ["A", "C"] });
    expect(await listNames(user.cookie, `parent=${B._id}&trashMode=true`)).toEqual({ files: [], folders: [] });
    expect((await fileRow(files.b._id)).metadata.trashedWith).toBeUndefined();
    expect((await folderRow(folders.C._id)).trashedWith).toBeUndefined();
    // c.txt went with C, not with A.
    expect((await fileRow(files.c._id)).metadata.trashedWith).toBe(folders.C._id);

    // Restoring A brings back what was trashed with it, nothing more.
    await patch(user.cookie, "/folder-service/restore", { id: A._id });
    expect((await folderRow(B._id)).trashed).toBeNull();
    expect((await fileRow(files.a._id)).metadata.trashed).toBeNull();
    expect((await fileRow(files.b._id)).metadata.trashed).toBe(true);
    expect((await folderRow(folders.C._id)).trashed).toBe(true);
    expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({ files: ["b.txt"], folders: ["C"] });

    // Now that B is back, b.txt and C are restored into it.
    await patch(user.cookie, "/file-service/restore-multi", {
      items: [
        { type: "file", id: files.b._id },
        { type: "folder", id: folders.C._id },
      ],
    });
    expect(await listNames(user.cookie, `parent=${B._id}`)).toEqual({ files: ["b.txt"], folders: ["C"] });
    expect((await fileRow(files.c._id)).metadata.trashed).toBeNull();
  });

  test("a folder restored from inside a trashed folder goes to the root with its subtree", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    const res = await patch(user.cookie, "/file-service/restore-multi", { items: [{ type: "folder", id: folders.B._id }] });
    expect(res.body.items).toEqual([{ id: folders.B._id, type: "folder", parent: "/", parentName: null }]);
    expect((await folderRow(folders.B._id)).parentList).toEqual(["/"]);
    const c = await folderRow(folders.C._id);
    expect(c.trashed).toBeNull();
    expect(c.parentList).toEqual(["/", folders.B._id]);
    for (const k of ["b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashed).toBeNull();
    expect((await fileRow(files.c._id)).metadata.parentList).toBe(`/,${folders.B._id},${folders.C._id}`);
    // A and a.txt stay in the trash.
    expect((await fileRow(files.a._id)).metadata.trashed).toBe(true);
    expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({ files: [], folders: ["A"] });
  });

  test("a folder whose parent was deleted meanwhile is restored to the root", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.B._id });
    await patch(user.cookie, "/folder-service/trash", { id: folders.R._id });
    expect((await del(user.cookie, "/folder-service/remove", { id: folders.R._id })).status).toBe(200);
    expect(await folderRow(folders.A._id)).toBeNull();
    expect(await fileRow(files.a._id)).toBeNull();
    // B was trashed on its own, so it survives in the trash with its subtree.
    expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({ files: [], folders: ["B"] });

    const restore = await patch(user.cookie, "/folder-service/restore", { id: folders.B._id });
    expect(restore.status).toBe(200);
    expect(restore.body.parent).toBe("/");
    expect((await folderRow(folders.C._id)).parentList).toEqual(["/", folders.B._id]);
    expect((await fileRow(files.c._id)).metadata.parentList).toBe(`/,${folders.B._id},${folders.C._id}`);
    expect((await listNames(user.cookie, "parent=/")).folders).toEqual(["B", "Other"]);
  });

  describe("rows trashed by myDrive 4.0.x (re-rooted, no trash record)", () => {
    // What 4.0.x left behind after trashing nested folder A: A moved to the
    // root, B and C trashed with their old ancestry, the files not trashed.
    // After trashing root-level folder Other with a file in it: both trashed.
    const legacyTrash = async () => {
      const tree = await buildTree();
      const { folders } = tree;
      const other = await uploadFile(tree.user.cookie, { name: "o.txt", data: Buffer.from("o"), parent: folders.Other._id });
      tree.files.o = await fileRow(other.body._id);
      await ctx.collections.folders.updateOne({ _id: oid(folders.A._id) }, { $set: { trashed: true, parent: "/", parentList: ["/"] } });
      await ctx.collections.folders.updateMany({ _id: { $in: [oid(folders.B._id), oid(folders.C._id)] } }, { $set: { trashed: true } });
      await ctx.collections.folders.updateOne({ _id: oid(folders.Other._id) }, { $set: { trashed: true } });
      await ctx.collections.files.updateOne({ _id: oid(other.body._id) }, { $set: { "metadata.trashed": true } });
      return tree;
    };

    test("are listed once, at the top level of the trash", async () => {
      const { user, folders } = await legacyTrash();
      expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({ files: [], folders: ["A", "Other"] });
      expect(await listNames(user.cookie, `parent=${folders.A._id}&trashMode=true`)).toEqual({ files: [], folders: ["B"] });
      expect(await listNames(user.cookie, `parent=${folders.Other._id}&trashMode=true`)).toEqual({ files: ["o.txt"], folders: [] });
    });

    test("restore brings the subtree back at the root and repairs its ancestry", async () => {
      const { user, folders, files } = await legacyTrash();
      const res = await patch(user.cookie, "/file-service/restore-multi", {
        items: [
          { type: "folder", id: folders.A._id },
          { type: "folder", id: folders.Other._id },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.items.map((i) => i.parent)).toEqual(["/", "/"]);
      for (const f of ["A", "B", "C", "Other"]) expect((await folderRow(folders[f]._id)).trashed).toBeNull();
      expect((await fileRow(files.o._id)).metadata.trashed).toBeNull();
      expect((await folderRow(folders.B._id)).parentList).toEqual(["/", folders.A._id]);
      expect((await fileRow(files.c._id)).metadata.parentList).toBe(`/,${folders.A._id},${folders.B._id},${folders.C._id}`);
      expect((await listNames(user.cookie, "parent=/")).folders).toEqual(["A", "Other", "R"]);
    });

    test("empty trash deletes them with everything below", async () => {
      const { user, folders, files } = await legacyTrash();
      const res = await del(user.cookie, "/folder-service/empty-trash");
      expect(res.status).toBe(200);
      for (const f of ["A", "B", "C", "Other"]) expect(await folderRow(folders[f]._id)).toBeNull();
      for (const k of ["a", "b", "c", "o"]) {
        expect(await fileRow(files[k]._id)).toBeNull();
        expect(blobExists(files[k])).toBe(false);
      }
      expect(await folderRow(folders.R._id)).not.toBeNull();
      expect(await fileRow(files.r._id)).not.toBeNull();
    });
  });

  test("trash-multi and restore-multi on folders", async () => {
    const { user, folders } = await buildTree();
    const items = [
      { type: "folder", id: folders.Other._id, folder: { parentList: ["/"] } },
      { type: "folder", id: folders.R._id, folder: { parentList: ["/"] } },
    ];
    expect((await patch(user.cookie, "/file-service/trash-multi", { items })).status).toBe(200);
    expect((await folderRow(folders.Other._id)).trashed).toBe(true);
    expect((await folderRow(folders.C._id)).trashed).toBe(true);
    expect((await patch(user.cookie, "/file-service/restore-multi", { items })).status).toBe(200);
    expect((await folderRow(folders.Other._id)).trashed).toBeNull();
    expect((await folderRow(folders.C._id)).trashed).toBeNull();
  });
});

describe("folders: move", () => {
  test("moving a nested folder rewrites the ancestry of every folder and file below it", async () => {
    const { user, folders, files } = await buildTree();
    const { A, B, C, Other } = folders;
    const res = await patch(user.cookie, "/folder-service/move", { id: A._id, parentID: Other._id });
    expect(res.status).toBe(200);
    expect((await folderRow(A._id)).parentList).toEqual(["/", Other._id]);
    expect((await folderRow(B._id)).parentList).toEqual(["/", Other._id, A._id]);
    expect((await folderRow(C._id)).parentList).toEqual(["/", Other._id, A._id, B._id]);
    expect((await fileRow(files.a._id)).metadata.parentList).toBe(`/,${Other._id},${A._id}`);
    expect((await fileRow(files.c._id)).metadata.parentList).toBe(`/,${Other._id},${A._id},${B._id},${C._id}`);
    expect((await listNames(user.cookie, `parent=${Other._id}`)).folders).toEqual(["A"]);
  });

  test("moving a folder to the root", async () => {
    const { user, folders, files } = await buildTree();
    const res = await patch(user.cookie, "/folder-service/move", { id: folders.B._id, parentID: "/" });
    expect(res.status).toBe(200);
    expect((await folderRow(folders.B._id)).parentList).toEqual(["/"]);
    expect((await folderRow(folders.C._id)).parentList).toEqual(["/", folders.B._id]);
    expect((await fileRow(files.c._id)).metadata.parentList).toBe(`/,${folders.B._id},${folders.C._id}`);
  });

  test("moving a folder into its own descendant is rejected", async () => {
    const { user, folders } = await buildTree();
    const res = await patch(user.cookie, "/folder-service/move", { id: folders.A._id, parentID: folders.C._id });
    expect(res.status).toBe(400);
    expect(res.text).toBe("Cannot move a folder into itself");
    expect((await folderRow(folders.A._id)).parent).toBe(folders.R._id);
    expect((await folderRow(folders.C._id)).parentList).toEqual(["/", folders.R._id, folders.A._id, folders.B._id]);
  });

  test("moving a folder into itself is rejected, also through move-multi, which then moves nothing", async () => {
    const { user, folders, files } = await buildTree();
    const self = await patch(user.cookie, "/folder-service/move", { id: folders.A._id, parentID: folders.A._id });
    expect(self.status).toBe(400);
    const multi = await patch(user.cookie, "/file-service/move-multi", {
      items: [
        { type: "file", id: files.root._id },
        { type: "folder", id: folders.R._id },
      ],
      parentID: folders.B._id,
    });
    expect(multi.status).toBe(400);
    expect((await fileRow(files.root._id)).metadata.parent).toBe("/");
    expect((await folderRow(folders.R._id)).parent).toBe("/");
  });

  test("a folder cannot be moved into a folder in the trash", async () => {
    const { user, folders } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.Other._id });
    const res = await patch(user.cookie, "/folder-service/move", { id: folders.A._id, parentID: folders.Other._id });
    expect(res.status).toBe(400);
    expect((await folderRow(folders.A._id)).parent).toBe(folders.R._id);
  });

  test("trashed items below a moved folder follow it, and restore into the new place", async () => {
    const { user, folders, files } = await buildTree();
    const { A, B, C, Other } = folders;
    await patch(user.cookie, "/file-service/trash", { id: files.b._id });
    await patch(user.cookie, "/folder-service/trash", { id: C._id });
    expect((await patch(user.cookie, "/folder-service/move", { id: A._id, parentID: Other._id })).status).toBe(200);
    expect((await fileRow(files.b._id)).metadata.parentList).toBe(`/,${Other._id},${A._id},${B._id}`);
    expect((await folderRow(C._id)).parentList).toEqual(["/", Other._id, A._id, B._id]);
    expect((await fileRow(files.c._id)).metadata.parentList).toBe(`/,${Other._id},${A._id},${B._id},${C._id}`);

    await patch(user.cookie, "/file-service/restore-multi", {
      items: [
        { type: "file", id: files.b._id },
        { type: "folder", id: C._id },
      ],
    });
    expect(await listNames(user.cookie, `parent=${B._id}`)).toEqual({ files: ["b.txt"], folders: ["C"] });
  });
});

describe("folders: permanent delete", () => {
  test("deleting a folder deletes the rows of all its descendant folders", async () => {
    const { user, folders } = await buildTree();
    await del(user.cookie, "/folder-service/remove", { id: folders.R._id });
    for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).toBeNull();
  });

  test("deleting a root-level folder deletes every folder, file and blob below it and nothing else", async () => {
    const { user, folders, files } = await buildTree();
    const res = await del(user.cookie, "/folder-service/remove", { id: folders.R._id });
    expect(res.status).toBe(200);
    expect(await folderRow(folders.R._id)).toBeNull();
    for (const k of ["r", "a", "b", "c"]) {
      expect(await fileRow(files[k]._id)).toBeNull();
      expect(blobExists(files[k])).toBe(false);
    }
    for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).toBeNull();
    expect(await folderRow(folders.Other._id)).not.toBeNull();
    expect(await fileRow(files.root._id)).not.toBeNull();
    expect(blobExists(files.root)).toBe(true);
  });

  test("deleting a nested folder that was not trashed deletes the files below it", async () => {
    const { user, folders, files } = await buildTree();
    const res = await del(user.cookie, "/folder-service/remove", { id: folders.A._id });
    expect(res.status).toBe(200);
    for (const k of ["a", "b", "c"]) {
      expect(await fileRow(files[k]._id)).toBeNull();
      expect(blobExists(files[k])).toBe(false);
    }
    expect(await fileRow(files.r._id)).not.toBeNull();
  });

  test("deleting a trashed nested folder deletes its files and blobs", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    await del(user.cookie, "/folder-service/remove", { id: folders.A._id });
    for (const k of ["a", "b", "c"]) {
      expect(await fileRow(files[k]._id)).toBeNull();
      expect(blobExists(files[k])).toBe(false);
    }
  });

  test("deleting a trashed nested folder leaves no rows behind and frees the storage", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    const res = await del(user.cookie, "/folder-service/remove", { id: folders.A._id });
    expect(res.status).toBe(200);
    for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).toBeNull();
    const search = await request().get("/file-service/list?search=a.txt").set("Cookie", user.cookie);
    expect(search.body).toEqual([]);
    const usage = await request().get("/file-service/storage-usage").set("Cookie", user.cookie);
    expect(usage.body.myDrive).toBe(2 * 32);
    expect(await fileRow(files.r._id)).not.toBeNull();
  });

  test("deleting a folder whose file has no thumbnail document left still deletes everything", async () => {
    const { user, folders, files } = await buildTree();
    await ctx.collections.files.updateOne(
      { _id: oid(files.a._id) },
      { $set: { "metadata.hasThumbnail": true, "metadata.thumbnailID": "5f7e5d8d1f962d5a0f5e8a9e" } }
    );
    fs.rmSync(harness.storedPathFor(files.b));
    const res = await del(user.cookie, "/folder-service/remove", { id: folders.A._id });
    expect(res.status).toBe(200);
    for (const k of ["a", "b", "c"]) expect(await fileRow(files[k]._id)).toBeNull();
    for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).toBeNull();
  });

  test("a folder delete that cannot remove a blob answers 500 and keeps that file reachable", async () => {
    const { user, folders, files } = await buildTree();
    const blob = harness.storedPathFor(files.c);
    fs.rmSync(blob);
    fs.mkdirSync(blob);
    try {
      const res = await del(user.cookie, "/folder-service/remove", { id: folders.A._id });
      expect(res.status).toBe(500);
      expect(res.text).toBe("1 of 3 files in the folder could not be deleted");
      expect(await fileRow(files.a._id)).toBeNull();
      expect(await fileRow(files.c._id)).not.toBeNull();
      for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).not.toBeNull();
    } finally {
      fs.rmSync(blob, { recursive: true });
    }
  });

  test("remove-multi deletes deeper folders first and their files", async () => {
    const { user, folders, files } = await buildTree();
    const res = await del(user.cookie, "/file-service/remove-multi", {
      items: [
        { type: "folder", id: folders.R._id, folder: { parentList: ["/"] } },
        { type: "folder", id: folders.B._id, folder: { parentList: ["/", folders.R._id, folders.A._id] } },
      ],
    });
    expect(res.status).toBe(200);
    expect(await folderRow(folders.R._id)).toBeNull();
    expect(await folderRow(folders.B._id)).toBeNull();
    for (const k of ["r", "a", "b", "c"]) expect(blobExists(files[k])).toBe(false);
  });
});

describe("empty trash", () => {
  test("deletes everything in the trash of the user, and nothing else", async () => {
    const mine = await buildTree();
    const theirs = await buildTree();
    const { user, folders, files } = mine;
    await patch(user.cookie, "/file-service/trash", { id: files.root._id });
    await patch(user.cookie, "/file-service/trash", { id: files.c._id });
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    await patch(theirs.user.cookie, "/folder-service/trash", { id: theirs.folders.R._id });

    const before = await request().get("/file-service/storage-usage").set("Cookie", user.cookie);
    expect(before.body.myDrive).toBe(5 * 32);

    const res = await del(user.cookie, "/folder-service/empty-trash");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ files: 4, folders: 3 });
    for (const k of ["root", "a", "b", "c"]) {
      expect(await fileRow(files[k]._id)).toBeNull();
      expect(blobExists(files[k])).toBe(false);
    }
    for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).toBeNull();
    expect(await fileRow(files.r._id)).not.toBeNull();
    expect(blobExists(files.r)).toBe(true);
    for (const f of ["R", "Other"]) expect(await folderRow(folders[f]._id)).not.toBeNull();
    expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({ files: [], folders: [] });

    const after = await request().get("/file-service/storage-usage").set("Cookie", user.cookie);
    expect(after.body.myDrive).toBe(32);

    expect(await ctx.collections.files.countDocuments({ "metadata.owner": theirs.user.id })).toBe(5);
    expect(await ctx.collections.folders.countDocuments({ owner: theirs.user.id })).toBe(5);
    for (const f of Object.values(theirs.files)) expect(blobExists(f)).toBe(true);
  });

  test("an empty trash is a no-op; unauthenticated is refused", async () => {
    const { user } = await buildTree();
    expect((await request().delete("/folder-service/empty-trash")).status).toBe(401);
    const res = await request().delete("/folder-service/empty-trash").set("Cookie", user.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ files: 0, folders: 0 });
    expect(await ctx.collections.files.countDocuments({ "metadata.owner": user.id })).toBe(5);
  });

  test("tolerates missing blobs and thumbnail documents", async () => {
    const { user, folders, files } = await buildTree();
    await ctx.collections.files.updateOne(
      { _id: oid(files.b._id) },
      { $set: { "metadata.hasThumbnail": true, "metadata.thumbnailID": "5f7e5d8d1f962d5a0f5e8a9e" } }
    );
    fs.rmSync(harness.storedPathFor(files.a));
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    const res = await del(user.cookie, "/folder-service/empty-trash");
    expect(res.status).toBe(200);
    for (const k of ["a", "b", "c"]) expect(await fileRow(files[k]._id)).toBeNull();
  });

  test("the old remove-all endpoint is gone", async () => {
    const { user } = await buildTree();
    const res = await request().delete("/folder-service/remove-all").set("Cookie", user.cookie);
    expect(res.status).toBe(404);
    expect(await ctx.collections.files.countDocuments({ "metadata.owner": user.id })).toBe(5);
  });
});

describe("trash listing", () => {
  test("lists trashed top-level items only; items inside a trashed folder are reached through it", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.root._id });
    await patch(user.cookie, "/folder-service/trash", { id: folders.R._id });
    await patch(user.cookie, "/folder-service/trash", { id: folders.Other._id });
    expect(await listNames(user.cookie, "parent=/&trashMode=true")).toEqual({
      files: ["root.txt"],
      folders: ["Other", "R"],
    });
    expect(await listNames(user.cookie, `parent=${folders.R._id}&trashMode=true`)).toEqual({
      files: ["r.txt"],
      folders: ["A"],
    });
    expect(await listNames(user.cookie, "parent=/")).toEqual({ files: [], folders: [] });
    const usage = await request().get("/file-service/storage-usage").set("Cookie", user.cookie);
    // Trashed files still count towards usage.
    expect(usage.body.myDrive).toBe(5 * 32);
  });
});
