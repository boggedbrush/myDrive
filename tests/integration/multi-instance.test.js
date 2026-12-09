/**
 * Two instances of the app on one database, each with its own connection
 * pool (as two server processes behind a load balancer, or an old and a new
 * process during a restart). Every guarantee that used to rest on an
 * in-process lock must hold across instances, because the locks and
 * transactions are now in PostgreSQL:
 * - empty trash on one instance vs. restore on the other,
 * - folder A into B on one instance and B into A on the other,
 * - the same refresh token presented to both instances at once,
 * - password changes on both instances at once.
 */
const fs = require("fs");
const bcrypt = require("bcryptjs");
const harness = require("../utils/harness");
const { userDataKey, storedTokenFor } = require("../utils/crypto-reference");

const { uploadFile, createFolder, parseSetCookies, jwtPayload } = harness;
let ctx;
let one;
let two;

beforeAll(async () => {
  ctx = await harness.startApp();
  one = { request: harness.request };
  two = await harness.startSecondInstance();
});

const send = (instance, method, url, cookie, body) => {
  const req = instance.request()[method](url).set("Cookie", cookie);
  return body === undefined ? req : req.send(body);
};

test("the second instance is a separate app with its own pool", async () => {
  expect(two.server).not.toBe(ctx.server);
  const user = await harness.createUser();
  const res = await send(two, "get", "/user-service/user", user.cookie);
  expect(res.status).toBe(200);
  expect(res.body._id).toBe(user.id);
});

describe("empty trash on one instance, restore on the other", () => {
  test("the restored file is kept with its data, or the restore is refused and the file is gone", async () => {
    for (let round = 0; round < 3; round++) {
      const user = await harness.createUser();
      const F = await createFolder(user.cookie, "F");
      const files = [];
      for (let i = 0; i < 60; i++) {
        const up = await uploadFile(user.cookie, { name: `f${i}.txt`, data: Buffer.from(`file ${i}`), parent: F._id });
        files.push(await ctx.db.file(up.body._id));
      }
      expect((await send(one, "patch", "/folder-service/trash", user.cookie, { id: F._id })).status).toBe(200);
      const target = files[round * 20 + 10];
      const [empty, restore] = await Promise.all([
        send(one, "delete", "/folder-service/empty-trash", user.cookie),
        send(two, "patch", "/file-service/restore", user.cookie, { id: target._id }),
      ]);
      expect(empty.status).toBe(200);
      const row = await ctx.db.file(target._id);
      const blob = fs.existsSync(harness.storedPathFor(target));
      if (restore.status === 200) {
        expect(row).not.toBeNull();
        expect(row.metadata.trashed).toBeNull();
        expect(blob).toBe(true);
        expect(empty.body).toEqual({ files: 59, folders: 1 });
        // Restored to the root, as its folder went to the trash.
        expect(row.metadata.parent).toBe("/");
      } else {
        expect(restore.status).toBe(409);
        expect(row).toBeNull();
        expect(blob).toBe(false);
        expect(empty.body).toEqual({ files: 60, folders: 1 });
      }
      // Nothing else is left in the trash or on disk.
      expect(await ctx.db.countFiles({ owner: user.id, trashed: true })).toBe(0);
      for (const f of files) {
        if (f._id === target._id) continue;
        expect(fs.existsSync(harness.storedPathFor(f))).toBe(false);
      }
    }
  });
});

describe("folder moves on two instances", () => {
  test("A into B and B into A at the same time: one wins, the other is refused, no cycle", async () => {
    const user = await harness.createUser();
    for (let n = 0; n < 15; n++) {
      const A = await createFolder(user.cookie, `A${n}`);
      const B = await createFolder(user.cookie, `B${n}`);
      const [r1, r2] = await Promise.all([
        send(one, "patch", "/folder-service/move", user.cookie, { id: A._id, parentID: B._id }),
        send(two, "patch", "/folder-service/move", user.cookie, { id: B._id, parentID: A._id }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 400]);
      const a = await ctx.db.folder(A._id);
      const b = await ctx.db.folder(B._id);
      expect(a.parent === B._id && b.parent === A._id).toBe(false);
      // Both are still reachable from the root.
      expect([a.parentList, b.parentList].map((l) => l[0])).toEqual(["/", "/"]);
    }
  });
});

describe("refresh on two instances", () => {
  test("the same refresh token on both instances at once leaves one unused token, and the session goes on", async () => {
    const user = await harness.createUser({ uuid: "s" });
    const sid = jwtPayload(parseSetCookies(user.res)["access-token"].value).sid;
    const cookie = `refresh-token=${encodeURIComponent(parseSetCookies(user.res)["refresh-token"].value)}`;
    const refresh = (instance) =>
      instance.request().post("/user-service/get-token").set("Cookie", cookie).set("uuid", "s");
    const results = await Promise.all([refresh(one), refresh(two), refresh(one), refresh(two)]);
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const row = await ctx.db.user(user.email);
    const live = row.tokens.filter((t) => t.sid === sid && t.rotatedAt === undefined);
    expect(live).toHaveLength(1);
    const key = userDataKey(row, process.env.KEY);
    const winner = results.find((r) => storedTokenFor(parseSetCookies(r)["refresh-token"].value, key) === live[0].token);
    expect(winner).toBeDefined();
    const next = `refresh-token=${encodeURIComponent(parseSetCookies(winner)["refresh-token"].value)}`;
    const again = await two.request().post("/user-service/get-token").set("Cookie", next).set("uuid", "s");
    expect(again.status).toBe(201);
  });
});

describe("password changes on two instances", () => {
  test("one wins, and its password unwraps the same data key", async () => {
    for (let round = 0; round < 3; round++) {
      const user = await harness.createUser({ password: "first-password" });
      const before = await ctx.db.user(user.email);
      const key = userDataKey(before, process.env.KEY);
      const data = Buffer.from(`round ${round}`);
      const up = await uploadFile(user.cookie, { name: "r.txt", data });
      const passwords = ["pass-one-123", "pass-two-123"];
      const results = await Promise.all(
        [one, two].map((instance, i) =>
          send(instance, "patch", "/user-service/change-password", user.cookie, {
            oldPassword: "first-password",
            newPassword: passwords[i],
          })
        )
      );
      const winners = passwords.filter((_, i) => results[i].status === 200);
      expect(winners).toHaveLength(1);
      for (const r of results) if (r.status !== 200) expect([401, 409]).toContain(r.status);

      const after = await ctx.db.user(user.email);
      expect(await bcrypt.compare(winners[0], after.password)).toBe(true);
      expect(userDataKey(after, process.env.KEY).equals(key)).toBe(true);
      const login = await harness.login({ email: user.email, password: winners[0] });
      expect(login.res.status).toBe(200);
      const download = await harness.getBinary(`/file-service/download/${up.body._id}`, login.cookie);
      expect(download.body.equals(data)).toBe(true);
      const loser = passwords.find((p) => p !== winners[0]);
      expect((await harness.login({ email: user.email, password: loser })).res.status).toBe(401);
    }
  });
});
