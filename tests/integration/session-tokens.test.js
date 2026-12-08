/**
 * Ending a session ends every token issued in it.
 *
 * Video tokens: one issued before a logout-all, password change or reset
 * (user.tokensValidAfter) is refused, and so is one whose session has ended;
 * one issued from an access token of myDrive 4.0.x (no session id, so a
 * logout cannot find it) expires with that access token, not 24 hours
 * later.
 *
 * Refresh tokens: a session is one chain. Refreshing supersedes every other
 * unused token of the session; a used or superseded token is accepted for
 * a minute (concurrent refreshes), and presenting it later ends the
 * session, also once its entry has been pruned.
 */
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const harness = require("../utils/harness");
const { userDataKey, storedTokenFor } = require("../utils/crypto-reference");

const { request, getBinary, uploadFile, parseSetCookies, cookieHeader, jwtPayload } = harness;
let ctx;

beforeAll(async () => {
  ctx = await harness.startApp();
});

afterEach(() => {
  jest.useRealTimers();
});

const MINUTE = 60 * 1000;
const userRow = (email) => ctx.collections.users.findOne({ email });
const me = (cookie) => request().get("/user-service/user").set("Cookie", cookie);
const refresh = (refreshCookie, uuid = "s") =>
  request().post("/user-service/get-token").set("Cookie", refreshCookie).set("uuid", uuid);
const cookieFor = (res, name) => `${name}=${encodeURIComponent(parseSetCookies(res)[name].value)}`;
const unused = (row, sid) => row.tokens.filter((t) => t.sid === sid && t.rotatedAt === undefined);

const videoTokenFor = (cookie) =>
  request().get("/file-service/download/access-token-stream-video").set("Cookie", cookie).set("uuid", "s");
const stream = (videoCookie, fileID) =>
  getBinary(`/file-service/stream-video/${fileID}`, videoCookie).set("Range", "bytes=0-15");

describe("video tokens", () => {
  let u;
  let video;

  beforeEach(async () => {
    u = await harness.createUser({ uuid: "s" });
    video = (await uploadFile(u.cookie, { name: "v.mp4", data: Buffer.alloc(64, 1) })).body;
  });

  test("a video token issued before tokensValidAfter is refused", async () => {
    const res = await videoTokenFor(u.cookie);
    const videoCookie = cookieHeader(res);
    expect((await stream(videoCookie, video._id)).status).toBe(206);
    // As logout-all, a password change or a reset set it; the stored video
    // token is left in place, as a write racing with them could leave it.
    await ctx.collections.users.updateOne({ email: u.email }, { $set: { tokensValidAfter: Date.now() + 1000 } });
    expect((await userRow(u.email)).tempTokens).toHaveLength(1);
    expect((await stream(videoCookie, video._id)).status).toBe(401);
  });

  test("a video token whose session has ended is refused, even if it is still stored", async () => {
    const res = await videoTokenFor(u.cookie);
    const videoCookie = cookieHeader(res);
    const sid = jwtPayload(parseSetCookies(u.res)["access-token"].value).sid;
    expect((await userRow(u.email)).tempTokens[0].sid).toBe(sid);
    // The session's refresh entries are gone (logout), its video token is
    // not (stored by a request authenticated just before the logout).
    await ctx.collections.users.updateOne({ email: u.email }, { $pull: { tokens: { sid } } });
    expect((await stream(videoCookie, video._id)).status).toBe(401);
  });

  test("a video token from an access token without a session id expires with that access token", async () => {
    const iv = crypto.randomBytes(16);
    const legacyAccess = jwt.sign({ user: { _id: u.id, email: u.email }, iv }, ctx.env.passwordAccess, {
      expiresIn: String(5 * MINUTE),
    });
    const accessExp = jwtPayload(legacyAccess).exp;
    const res = await videoTokenFor(`access-token=${legacyAccess}`);
    expect(res.status).toBe(200);
    const token = parseSetCookies(res)["video-access-token"].value;
    expect(jwtPayload(token).exp).toBeLessThanOrEqual(accessExp);
    const videoCookie = `video-access-token=${token}`;
    expect((await stream(videoCookie, video._id)).status).toBe(206);

    harness.useFakeDate(Date.now() + 6 * MINUTE);
    expect((await stream(videoCookie, video._id)).status).toBe(401);
  });

  test("a video token from a session's access token still lasts 24 hours while the session lives", async () => {
    const res = await videoTokenFor(u.cookie);
    const payload = jwtPayload(parseSetCookies(res)["video-access-token"].value);
    expect(payload.exp - payload.iat).toBe(24 * 60 * 60);
  });
});

describe("refresh tokens: one chain per session", () => {
  test("a refresh token whose entry was pruned ends the session when presented", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser({ uuid: "s" });
    const sid = jwtPayload(parseSetCookies(u.res)["access-token"].value).sid;
    const stolen = cookieFor(u.res, "refresh-token");
    let res = u.res;
    for (let i = 1; i <= 3; i++) {
      jest.useRealTimers();
      harness.useFakeDate(t0 + i * 20 * MINUTE);
      res = await refresh(cookieFor(res, "refresh-token"));
      expect(res.status).toBe(201);
    }
    // The first token's entry is gone (pruned after its grace period).
    const row = await userRow(u.email);
    expect(row.tokens).toHaveLength(2);

    expect((await refresh(stolen)).status).toBe(401);
    expect((await userRow(u.email)).tokens.filter((t) => t.sid === sid)).toEqual([]);
    expect((await refresh(cookieFor(res, "refresh-token"))).status).toBe(401);
    expect((await me(cookieHeader(res))).status).toBe(401);
  });

  test("a replay within the grace period does not leave a second chain", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser({ uuid: "s" });
    const sid = jwtPayload(parseSetCookies(u.res)["access-token"].value).sid;
    const first = cookieFor(u.res, "refresh-token");

    const owner = await refresh(first);
    expect(owner.status).toBe(201);
    // A copy of the first token, presented within the grace period.
    const replay = await refresh(first);
    expect(replay.status).toBe(201);
    expect(jwtPayload(parseSetCookies(replay)["access-token"].value).sid).toBe(sid);
    // The session has one unused token: the newest.
    expect(unused(await userRow(u.email), sid)).toHaveLength(1);

    // Whichever side refreshes next after the grace period with a
    // superseded token ends the session for both.
    jest.useRealTimers();
    harness.useFakeDate(t0 + 2 * MINUTE);
    expect((await refresh(cookieFor(owner, "refresh-token"))).status).toBe(401);
    expect((await refresh(cookieFor(replay, "refresh-token"))).status).toBe(401);
    expect((await me(cookieHeader(replay))).status).toBe(401);
    expect((await userRow(u.email)).tokens).toEqual([]);
  });

  test("concurrent refreshes with one token leave one unused token, and the session goes on", async () => {
    const u = await harness.createUser({ uuid: "s" });
    const sid = jwtPayload(parseSetCookies(u.res)["access-token"].value).sid;
    const first = cookieFor(u.res, "refresh-token");
    const results = await Promise.all(Array.from({ length: 5 }, () => refresh(first)));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const row = await userRow(u.email);
    const live = unused(row, sid);
    expect(live).toHaveLength(1);
    // The response whose token is the unused one goes on; the others' are
    // superseded.
    const key = userDataKey(row, process.env.KEY);
    const winner = results.find((r) => storedTokenFor(parseSetCookies(r)["refresh-token"].value, key) === live[0].token);
    expect(winner).toBeDefined();
    expect((await refresh(cookieFor(winner, "refresh-token"))).status).toBe(201);
  });

  test("a refresh racing with logout does not bring the session back", async () => {
    const u = await harness.createUser({ uuid: "s" });
    const refreshCookie = cookieFor(u.res, "refresh-token");
    const [, res] = await Promise.all([
      request().post("/user-service/logout").set("Cookie", u.cookie),
      refresh(refreshCookie),
    ]);
    // Either the refresh came first (and logout then ended the session it
    // continued) or it was refused; no token of the session is left.
    const row = await userRow(u.email);
    expect(row.tokens).toEqual([]);
    if (res.status === 201) expect((await me(cookieHeader(res))).status).toBe(401);
    else expect(res.status).toBe(401);
  });

  test("other sessions are not affected", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser({ uuid: "s" });
    const other = await harness.login({ email: u.email, password: u.password, uuid: "o" });
    const first = cookieFor(u.res, "refresh-token");
    await refresh(first);
    jest.useRealTimers();
    harness.useFakeDate(t0 + 2 * MINUTE);
    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(cookieFor(other.res, "refresh-token"), "o")).status).toBe(201);
  });
});
