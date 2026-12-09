/**
 * Operations on one user's tree that run at the same time, and operations
 * interrupted midway, must not lose data or leave items that are neither
 * listed anywhere nor recoverable:
 * - empty trash vs. restore,
 * - concurrent folder moves (no cycles), also from separate service
 *   instances,
 * - items that are not in the trash below a trashed folder (what a race or
 *   an interrupted restore can leave) are not deleted with it,
 * - an interrupted folder restore leaves everything visible and can be
 *   finished by restoring again.
 */
const fs = require("fs");
const harness = require("../utils/harness");

const { request, uploadFile, createFolder } = harness;
let ctx;

beforeAll(async () => {
  ctx = await harness.startApp();
});

const fileRow = (id) => ctx.db.file(id);
const folderRow = (id) => ctx.db.folder(id);
const patch = (cookie, url, body) => request().patch(url).set("Cookie", cookie).send(body);
const del = (cookie, url, body) => request().delete(url).set("Cookie", cookie).send(body);
const put = async (cookie, name, parent = "/") => {
  const res = await uploadFile(cookie, { name, data: Buffer.from(`content of ${name}`), parent });
  expect(res.status).toBe(200);
  return fileRow(res.body._id);
};

/** Resolves as soon as fn() is true, checking about every millisecond. */
const until = (fn, timeoutMs = 20000) =>
  new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      if (fn()) return resolve();
      if (Date.now() > deadline) return reject(new Error("until: timed out"));
      setTimeout(check, 1);
    };
    check();
  });

/**
 * Every trashed item must be reachable in the trash: trashed on its own (a
 * top-level trash item) or trashed along with a folder that is itself in
 * the trash.
 */
const expectTrashConsistent = async (userID) => {
  const trashedFolders = await ctx.db.findFolders({ owner: userID, trashed: true });
  const trashedIDs = new Set(trashedFolders.map((f) => f._id.toString()));
  const files = await ctx.db.findFiles({ owner: userID, trashed: true });
  const orphans = [
    ...trashedFolders.filter((f) => f.trashedWith && !trashedIDs.has(f.trashedWith)).map((f) => f.name),
    ...files.filter((f) => f.metadata.trashedWith && !trashedIDs.has(f.metadata.trashedWith)).map((f) => f.filename),
  ];
  expect(orphans).toEqual([]);
};

describe("empty trash vs. restore", () => {
  test("a file restored while empty-trash runs is either restored (and kept) or refused (and deleted)", async () => {
    const user = await harness.createUser();
    const F = await createFolder(user.cookie, "F");
    const files = [];
    for (let i = 0; i < 200; i++) files.push(await put(user.cookie, `f${i}.txt`, F._id));
    expect((await patch(user.cookie, "/folder-service/trash", { id: F._id })).status).toBe(200);

    const first = harness.storedPathFor(files[0]);
    const last = files[files.length - 1];
    const empty = del(user.cookie, "/folder-service/empty-trash").then((r) => r);
    // Empty trash is deleting blobs now: restore the file it reaches last.
    await until(() => !fs.existsSync(first));
    const restore = await patch(user.cookie, "/file-service/restore", { id: last._id });
    const emptyRes = await empty;

    expect(emptyRes.status).toBe(200);
    const row = await fileRow(last._id);
    const blob = fs.existsSync(harness.storedPathFor(last));
    if (restore.status === 200) {
      // The restore won: the file is back, with its data.
      expect(row).not.toBeNull();
      expect(row.metadata.trashed).toBeNull();
      expect(blob).toBe(true);
    } else {
      // Too late: the file was already being deleted, and the restore said so.
      expect(restore.status).toBe(409);
      expect(row).toBeNull();
      expect(blob).toBe(false);
    }
    // The deletion was under way when the restore came, so it must lose.
    expect(restore.status).toBe(409);
    expect(emptyRes.body).toEqual({ files: 200, folders: 1 });
  });
});

describe("items not in the trash below a trashed folder", () => {
  // What a move or upload racing with the trashing of the folder, or a
  // restore interrupted midway, could leave behind.
  const liveFileInTrashedFolder = async () => {
    const user = await harness.createUser();
    const F = await createFolder(user.cookie, "F");
    const S = await createFolder(user.cookie, "S", F._id);
    const live = await put(user.cookie, "live.txt", S._id);
    const binned = await put(user.cookie, "binned.txt", F._id);
    await patch(user.cookie, "/folder-service/trash", { id: F._id });
    await ctx.db.updateFile(live._id, {
      "metadata.trashed": null,
      "metadata.trashedAt": undefined,
      "metadata.trashedWith": undefined,
    });
    return { user, F, S, live, binned };
  };

  test("empty trash keeps them and the folders that lead to them", async () => {
    const { user, F, S, live, binned } = await liveFileInTrashedFolder();
    const res = await del(user.cookie, "/folder-service/empty-trash");
    expect(res.status).toBe(200);
    expect(await fileRow(binned._id)).toBeNull();
    expect(await fileRow(live._id)).not.toBeNull();
    expect(fs.existsSync(harness.storedPathFor(live))).toBe(true);
    // F stays in the trash, so restoring it brings the file back into view.
    expect((await folderRow(F._id)).trashed).toBe(true);
    expect(await folderRow(S._id)).not.toBeNull();
    expect((await patch(user.cookie, "/folder-service/restore", { id: F._id })).status).toBe(200);
    const list = await request().get(`/file-service/list?parent=${S._id}`).set("Cookie", user.cookie);
    expect(list.body.map((f) => f.filename)).toEqual(["live.txt"]);
  });

  test("deleting the trashed folder for good keeps them too", async () => {
    const { user, F, live, binned } = await liveFileInTrashedFolder();
    const res = await del(user.cookie, "/folder-service/remove", { id: F._id });
    expect(res.status).toBe(200);
    expect(await fileRow(binned._id)).toBeNull();
    expect(await fileRow(live._id)).not.toBeNull();
    expect(await folderRow(F._id)).not.toBeNull();
  });

  test("remove-multi keeps them too", async () => {
    const { user, F, live, binned } = await liveFileInTrashedFolder();
    const res = await del(user.cookie, "/file-service/remove-multi", { items: [{ type: "folder", id: F._id }] });
    expect(res.status).toBe(200);
    expect(await fileRow(binned._id)).toBeNull();
    expect(await fileRow(live._id)).not.toBeNull();
  });

  test("an item trashed with a folder that is out of the trash again is not deleted by empty trash", async () => {
    const user = await harness.createUser();
    const F = await createFolder(user.cookie, "F");
    const x = await put(user.cookie, "x.txt", F._id);
    await patch(user.cookie, "/folder-service/trash", { id: F._id });
    // F is back, x is still marked as trashed with it (not listed anywhere
    // in the trash).
    await ctx.db.updateFolder(F._id, { trashed: null, trashedAt: undefined });
    const res = await del(user.cookie, "/folder-service/empty-trash");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ files: 0, folders: 0 });
    expect(await fileRow(x._id)).not.toBeNull();
  });
});

describe("moves and uploads racing the trashing of their target folder", () => {
  // Either the item lands first and goes to the trash with the folder, or
  // the folder is trashed first and the item is refused. Never an item that
  // is not in the trash inside a trashed folder (listed nowhere).
  const expectNotStranded = async (itemID, folderID) => {
    const item = await fileRow(itemID);
    const folder = await folderRow(folderID);
    if (item && item.metadata.parent === folderID && folder.trashed) {
      expect(item.metadata.trashed).toBe(true);
    }
  };

  test("move vs. trash", async () => {
    const user = await harness.createUser();
    for (let n = 0; n < 15; n++) {
      const F = await createFolder(user.cookie, `F${n}`);
      const x = await put(user.cookie, `x${n}.txt`);
      await Promise.all([
        patch(user.cookie, "/file-service/move", { id: x._id, parentID: F._id }),
        patch(user.cookie, "/folder-service/trash", { id: F._id }),
      ]);
      await expectNotStranded(x._id, F._id);
    }
  });

  test("upload vs. trash", async () => {
    const user = await harness.createUser();
    for (let n = 0; n < 15; n++) {
      const F = await createFolder(user.cookie, `F${n}`);
      const [up] = await Promise.all([
        uploadFile(user.cookie, { name: `u${n}.txt`, data: Buffer.from("u"), parent: F._id }),
        patch(user.cookie, "/folder-service/trash", { id: F._id }),
      ]);
      if (up.status === 200) await expectNotStranded(up.body._id, F._id);
      else expect(up.status).toBe(400);
    }
  });
});

describe("an interrupted folder restore", () => {
  test("leaves every trashed item listed in the trash, and restoring again finishes it", async () => {
    const user = await harness.createUser();
    const F = await createFolder(user.cookie, "F");
    const S = await createFolder(user.cookie, "S", F._id);
    const x = await put(user.cookie, "x.txt", F._id);
    const y = await put(user.cookie, "y.txt", S._id);
    await patch(user.cookie, "/folder-service/trash", { id: F._id });

    // The step that takes the files out of the trash fails, in the database
    // itself. The sequence counts the failures (sequences are not rolled
    // back with the transaction).
    await ctx.db.query("CREATE SEQUENCE test_restore_failures");
    await ctx.db.query(`
      CREATE FUNCTION test_fail_restore() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.trashed AND NOT NEW.trashed THEN
          PERFORM nextval('test_restore_failures');
          RAISE EXCEPTION 'simulated failure';
        END IF;
        RETURN NEW;
      END $$`);
    await ctx.db.query(
      "CREATE TRIGGER test_fail_restore BEFORE UPDATE ON files FOR EACH ROW EXECUTE FUNCTION test_fail_restore()"
    );
    let first;
    try {
      first = await patch(user.cookie, "/folder-service/restore", { id: F._id });
    } finally {
      await ctx.db.query("DROP TRIGGER test_fail_restore ON files");
      await ctx.db.query("DROP FUNCTION test_fail_restore()");
    }
    const failed = (await ctx.db.query("SELECT is_called FROM test_restore_failures"))[0].is_called;
    expect(failed).toBe(true);
    expect(first.status).toBe(500);
    await expectTrashConsistent(user.id);

    const second = await patch(user.cookie, "/folder-service/restore", { id: F._id });
    expect(second.status).toBe(200);
    expect((await folderRow(F._id)).trashed).toBeNull();
    expect((await folderRow(S._id)).trashed).toBeNull();
    expect((await fileRow(x._id)).metadata.trashed).toBeNull();
    expect((await fileRow(y._id)).metadata.trashed).toBeNull();
  });
});

describe("concurrent folder moves", () => {
  const isCycle = async (A, B) => {
    const a = await folderRow(A._id);
    const b = await folderRow(B._id);
    return a.parent === B._id && b.parent === A._id;
  };

  test("A into B and B into A at the same time: one wins, the other is refused, no cycle", async () => {
    const user = await harness.createUser();
    for (let n = 0; n < 15; n++) {
      const A = await createFolder(user.cookie, `A${n}`);
      const B = await createFolder(user.cookie, `B${n}`);
      const [r1, r2] = await Promise.all([
        patch(user.cookie, "/folder-service/move", { id: A._id, parentID: B._id }),
        patch(user.cookie, "/folder-service/move", { id: B._id, parentID: A._id }),
      ]);
      expect(await isCycle(A, B)).toBe(false);
      expect([r1.status, r2.status].sort()).toEqual([200, 400]);
    }
  });

  test("move-multi racing a move the other way cannot make a cycle either", async () => {
    const user = await harness.createUser();
    for (let n = 0; n < 10; n++) {
      const A = await createFolder(user.cookie, `A${n}`);
      const B = await createFolder(user.cookie, `B${n}`);
      await Promise.all([
        patch(user.cookie, "/file-service/move-multi", { items: [{ type: "folder", id: A._id }], parentID: B._id }),
        patch(user.cookie, "/folder-service/move", { id: B._id, parentID: A._id }),
      ]);
      expect(await isCycle(A, B)).toBe(false);
    }
  });

  // Two separate service instances, called directly (not through the
  // HTTP routes), stand in for two server processes: the per-user lock is
  // taken in the database (a transaction-scoped advisory lock), so it must
  // still serialize the moves and prevent the cycle. multi-instance.test.js
  // runs the same race through two complete app instances.
  test("without the in-process lock, the database guard still prevents the cycle", async () => {
    const FolderService = harness.distRequire("services/folder-service/folder-service").default;
    const one = new FolderService();
    const two = new FolderService();
    const user = await harness.createUser();
    for (let n = 0; n < 15; n++) {
      const A = await createFolder(user.cookie, `A${n}`);
      const B = await createFolder(user.cookie, `B${n}`);
      const results = await Promise.allSettled([
        one.moveFolderInTree(user.id, A._id, B._id),
        two.moveFolderInTree(user.id, B._id, A._id),
      ]);
      expect(await isCycle(A, B)).toBe(false);
      expect(results.some((r) => r.status === "rejected")).toBe(true);
      // Whatever happened, both are still reachable from the root.
      for (const id of [A._id, B._id]) {
        let current = await folderRow(id);
        const seen = new Set();
        while (current.parent !== "/") {
          expect(seen.has(current.parent)).toBe(false);
          seen.add(current.parent);
          current = await folderRow(current.parent);
        }
      }
    }
  });
});
