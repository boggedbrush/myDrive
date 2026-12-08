/**
 * Lifecycle and data integrity: trash, restore, move and permanent delete
 * for files and folders (single and multi), on nested trees, with their
 * database rows and their stored blobs.
 *
 * Every test builds its own user and tree, so tests do not depend on each
 * other. Known bugs are encoded as test.failing with the correct expected
 * behaviour; where today's behaviour loses or orphans data, a separate
 * "current behaviour" test pins it so that it stays visible.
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

  // Known bug: trashing a file in a folder rewrites its location to the
  // root, and restore never puts it back.
  test.failing("a restored file returns to its original folder", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.b._id });
    await patch(user.cookie, "/file-service/restore", { id: files.b._id });
    const row = await fileRow(files.b._id);
    expect(row.metadata.parent).toBe(folders.B._id);
    expect(row.metadata.parentList).toBe(files.b.metadata.parentList);
  });

  test("current behaviour: trashing a file in a folder moves it to the root, and it is restored there", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/file-service/trash", { id: files.b._id });
    let row = await fileRow(files.b._id);
    expect(row.metadata.trashed).toBe(true);
    expect(row.metadata.parent).toBe("/");
    expect(row.metadata.parentList).toBe("/");
    expect((await listNames(user.cookie, "parent=/&trashMode=true")).files).toEqual(["b.txt"]);

    await patch(user.cookie, "/file-service/restore", { id: files.b._id });
    row = await fileRow(files.b._id);
    expect(row.metadata.trashed).toBeNull();
    expect(row.metadata.parent).toBe("/");
    expect((await listNames(user.cookie, "parent=/")).files).toEqual(["b.txt", "root.txt"]);
    expect((await listNames(user.cookie, `parent=${folders.B._id}`)).files).toEqual([]);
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

  // Known bug: a file whose stored blob is already gone can never be
  // deleted (the blob unlink error aborts the delete before the row goes).
  test.failing("a file whose blob is missing can still be deleted", async () => {
    const { user, files } = await buildTree();
    fs.rmSync(harness.storedPathFor(files.root));
    const res = await del(user.cookie, "/file-service/remove", { id: files.root._id });
    expect(res.status).toBe(200);
    expect(await fileRow(files.root._id)).toBeNull();
  });

  test("current behaviour: deleting a file whose blob is missing is a 500 and the row stays", async () => {
    const { user, files } = await buildTree();
    fs.rmSync(harness.storedPathFor(files.root));
    const res = await del(user.cookie, "/file-service/remove", { id: files.root._id });
    expect(res.status).toBe(500);
    expect(await fileRow(files.root._id)).not.toBeNull();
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

    // Known bug: a missing thumbnail document makes the file undeletable.
    test.failing("can still be deleted", async () => {
      const { user, doc } = await setup();
      const res = await del(user.cookie, "/file-service/remove", { id: doc._id.toString() });
      expect(res.status).toBe(200);
      expect(await fileRow(doc._id)).toBeNull();
      expect(blobExists(doc)).toBe(false);
    });

    test("current behaviour: delete answers 404 and the file and its blob stay", async () => {
      const { user, doc } = await setup();
      const res = await del(user.cookie, "/file-service/remove", { id: doc._id.toString() });
      expect(res.status).toBe(404);
      expect(res.text).toBe("Thumbnail Not Found");
      expect(await fileRow(doc._id)).not.toBeNull();
      expect(blobExists(doc)).toBe(true);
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

  // Known bug: files inside a trashed NESTED folder (and its sub-folders)
  // are not trashed, because the folder is re-rooted first and the file
  // match is a substring regex on the re-rooted parent list.
  test.failing("trashing a nested folder trashes the files in its subtree", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    for (const k of ["a", "b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashed).toBe(true);
  });

  // Known bug: a trashed nested folder is moved to the root, and restore
  // leaves it there instead of under its original parent.
  test.failing("a restored nested folder returns under its original parent", async () => {
    const { user, folders } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    await patch(user.cookie, "/folder-service/restore", { id: folders.A._id });
    const a = await folderRow(folders.A._id);
    expect(a.parent).toBe(folders.R._id);
    expect(a.parentList).toEqual(["/", folders.R._id]);
  });

  test("current behaviour: trashing a nested folder re-roots it, trashes sub-folders, leaves its files live", async () => {
    const { user, folders, files } = await buildTree();
    const { R, A, B, C } = folders;
    expect((await patch(user.cookie, "/folder-service/trash", { id: A._id })).status).toBe(200);

    const a = await folderRow(A._id);
    expect(a.trashed).toBe(true);
    expect(a.parent).toBe("/");
    expect(a.parentList).toEqual(["/"]);
    expect((await folderRow(B._id)).trashed).toBe(true);
    expect((await folderRow(C._id)).trashed).toBe(true);
    // Sub-folders keep their old ancestry, which still names R.
    expect((await folderRow(B._id)).parentList).toEqual(["/", R._id, A._id]);
    expect((await folderRow(R._id)).trashed).toBeUndefined();

    // The files are not trashed: they stay live and show up in search,
    // quick-list and inside the trashed folder's non-trash listing.
    for (const k of ["a", "b", "c"]) expect((await fileRow(files[k]._id)).metadata.trashed).toBeUndefined();
    const search = await request().get("/file-service/list?search=.txt").set("Cookie", user.cookie);
    expect(search.body.map((f) => f.filename).sort()).toEqual(["a.txt", "b.txt", "c.txt", "r.txt", "root.txt"]);
    expect((await listNames(user.cookie, `parent=${A._id}`)).files).toEqual(["a.txt"]);

    expect((await listNames(user.cookie, "parent=/&trashMode=true")).folders).toEqual(["A"]);
    expect((await listNames(user.cookie, `parent=${R._id}`)).folders).toEqual([]);

    // Restore puts A at the root; the folders come back, the files were
    // never trashed.
    expect((await patch(user.cookie, "/folder-service/restore", { id: A._id })).status).toBe(200);
    const restored = await folderRow(A._id);
    expect(restored.trashed).toBeNull();
    expect(restored.parent).toBe("/");
    expect((await folderRow(C._id)).trashed).toBeNull();
    expect((await listNames(user.cookie, "parent=/")).folders).toEqual(["A", "Other", "R"]);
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

  // Known bug: there is no cycle check; a folder can be moved into its own
  // descendant, detaching the subtree from the root.
  test.failing("moving a folder into its own descendant is rejected", async () => {
    const { user, folders } = await buildTree();
    const res = await patch(user.cookie, "/folder-service/move", { id: folders.A._id, parentID: folders.C._id });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect((await folderRow(folders.A._id)).parent).toBe(folders.R._id);
  });

  test("current behaviour: moving a folder into its own descendant succeeds and detaches the subtree", async () => {
    const { user, folders } = await buildTree();
    const { R, A, C } = folders;
    const res = await patch(user.cookie, "/folder-service/move", { id: A._id, parentID: C._id });
    expect(res.status).toBe(200);
    const a = await folderRow(A._id);
    expect(a.parent).toBe(C._id);
    expect(a.parentList).toEqual(["/", R._id, A._id, folders.B._id, C._id]);
    // A is no longer reachable from the root or from R.
    expect((await listNames(user.cookie, `parent=${R._id}`)).folders).toEqual([]);
    expect((await listNames(user.cookie, "parent=/")).folders).toEqual(["Other", "R"]);
  });
});

describe("folders: permanent delete", () => {
  // Known bug: descendant folder rows survive a folder delete, because the
  // delete matches the stored string ids against an ObjectId.
  test.failing("deleting a folder deletes the rows of all its descendant folders", async () => {
    const { user, folders } = await buildTree();
    await del(user.cookie, "/folder-service/remove", { id: folders.R._id });
    for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).toBeNull();
  });

  test("current behaviour: deleting a root-level folder deletes all files and blobs below it but leaves descendant folder rows", async () => {
    const { user, folders, files } = await buildTree();
    const res = await del(user.cookie, "/folder-service/remove", { id: folders.R._id });
    expect(res.status).toBe(200);
    expect(await folderRow(folders.R._id)).toBeNull();
    for (const k of ["r", "a", "b", "c"]) {
      expect(await fileRow(files[k]._id)).toBeNull();
      expect(blobExists(files[k])).toBe(false);
    }
    for (const f of ["A", "B", "C"]) expect(await folderRow(folders[f]._id)).not.toBeNull();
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

  // Known bug: emptying a trashed nested folder from the trash leaves the
  // files of its subtree behind (rows and encrypted blobs), now pointing at
  // folders that no longer exist.
  test.failing("deleting a trashed nested folder deletes its files and blobs", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    await del(user.cookie, "/folder-service/remove", { id: folders.A._id });
    for (const k of ["a", "b", "c"]) {
      expect(await fileRow(files[k]._id)).toBeNull();
      expect(blobExists(files[k])).toBe(false);
    }
  });

  test("current behaviour: deleting a trashed nested folder orphans its files, which stay live and count as storage", async () => {
    const { user, folders, files } = await buildTree();
    await patch(user.cookie, "/folder-service/trash", { id: folders.A._id });
    const res = await del(user.cookie, "/folder-service/remove", { id: folders.A._id });
    expect(res.status).toBe(200);
    expect(await folderRow(folders.A._id)).toBeNull();
    for (const k of ["a", "b", "c"]) {
      const row = await fileRow(files[k]._id);
      expect(row).not.toBeNull();
      expect(row.metadata.trashed).toBeUndefined();
      expect(blobExists(files[k])).toBe(true);
    }
    // Folder rows of B and C also remain (trashed, under a deleted parent).
    expect((await folderRow(folders.B._id)).trashed).toBe(true);
    const search = await request().get("/file-service/list?search=a.txt").set("Cookie", user.cookie);
    expect(search.body.map((f) => f.filename)).toEqual(["a.txt"]);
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

describe("remove-all", () => {
  test("deletes every folder, file and blob of the user and nothing of other users", async () => {
    const mine = await buildTree();
    const theirs = await buildTree();
    const res = await del(mine.user.cookie, "/folder-service/remove-all", {});
    expect(res.status).toBe(200);
    expect(await ctx.collections.files.countDocuments({ "metadata.owner": mine.user.id })).toBe(0);
    expect(await ctx.collections.folders.countDocuments({ owner: mine.user.id })).toBe(0);
    for (const f of Object.values(mine.files)) expect(blobExists(f)).toBe(false);

    expect(await ctx.collections.files.countDocuments({ "metadata.owner": theirs.user.id })).toBe(5);
    expect(await ctx.collections.folders.countDocuments({ owner: theirs.user.id })).toBe(5);
    for (const f of Object.values(theirs.files)) expect(blobExists(f)).toBe(true);
  });

  test("needs no confirmation and no body (unauthenticated is still refused)", async () => {
    const { user } = await buildTree();
    expect((await request().delete("/folder-service/remove-all")).status).toBe(401);
    const res = await request().delete("/folder-service/remove-all").set("Cookie", user.cookie);
    expect(res.status).toBe(200);
    expect(await ctx.collections.files.countDocuments({ "metadata.owner": user.id })).toBe(0);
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
