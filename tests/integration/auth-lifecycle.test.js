/**
 * Auth lifecycle on the real app (email verification disabled; the email
 * flows are in auth-email.test.js): account creation, login, the uuid
 * browser-id header, access-token expiry, refresh, rotation and reuse,
 * logout, logout-all, change password, cookie attributes, sessions issued
 * by myDrive 4.0.x, and the authentication requirement of every route of
 * the real routers.
 */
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

const userRow = (email) => ctx.collections.users.findOne({ email });
const me = (cookie) => request().get("/user-service/user").set("Cookie", cookie);
const refresh = (refreshCookie, uuid) => {
  const req = request().post("/user-service/get-token").set("Cookie", refreshCookie);
  if (uuid !== undefined) req.set("uuid", uuid);
  return req;
};
const cookieFor = (res, name) => {
  const c = parseSetCookies(res)[name];
  return `${name}=${encodeURIComponent(c.value)}`;
};
const MINUTE = 60 * 1000;

/** A session as myDrive 4.0.x issued it: tokens without a session id. */
const legacySession = async (u, uuid = "legacy-browser") => {
  const row = await userRow(u.email);
  const iv = require("crypto").randomBytes(16);
  const time = Date.now();
  const accessToken = jwt.sign({ user: { _id: u.id, email: u.email }, iv }, ctx.env.passwordAccess, { expiresIn: String(21 * MINUTE) });
  const refreshToken = jwt.sign({ _id: u.id, iv, time }, ctx.env.passwordRefresh, { expiresIn: String(30 * 24 * 60 * MINUTE) });
  await ctx.collections.users.updateOne(
    { _id: row._id },
    { $push: { tokens: { token: storedTokenFor(refreshToken, userDataKey(row, process.env.KEY)), uuid, time } } }
  );
  return {
    access: `access-token=${accessToken}`,
    refresh: `refresh-token=${refreshToken}`,
  };
};

describe("account creation", () => {
  test("creates the user, its key material and a first session", async () => {
    const res = await request()
      .post("/user-service/create")
      .set("uuid", "browser-1")
      .send({ email: "New.User@Example.com", password: "secret-pass" });
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(false);
    // toJSON strips secrets; emailVerified is hidden while verification is off.
    expect(Object.keys(res.body.user).sort()).toEqual(["__v", "_id", "createdAt", "email", "updatedAt"]);
    expect(res.body.user.email).toBe("new.user@example.com");

    const row = await userRow("new.user@example.com");
    expect(row.password).toMatch(/^\$2[aby]\$08\$/);
    expect(row.publicKey).toMatch(/^[0-9a-f]{32}$/);
    expect(row.privateKey).toMatch(/^[0-9a-f]{128}$/);
    expect(userDataKey(row, process.env.KEY).length).toBe(32);
    expect(row.tokens).toHaveLength(1);
    expect(row.tokens[0].uuid).toBe("browser-1");
    const refreshToken = parseSetCookies(res)["refresh-token"].value;
    expect(row.tokens[0].token).toBe(storedTokenFor(refreshToken, userDataKey(row, process.env.KEY)));
    expect(row.tempTokens).toEqual([]);
    expect(row.emailVerified).toBeUndefined();
  });

  test("duplicate email is a 409 (case-insensitive)", async () => {
    await harness.createUser({ email: "dup@example.com" });
    const res = await request().post("/user-service/create").send({ email: "DUP@example.com", password: "secret-pass" });
    expect(res.status).toBe(409);
    expect(res.text).toBe("Email Already Exists");
  });

  test("without a uuid header the session is labelled 'unknown'", async () => {
    const res = await request().post("/user-service/create").send({ email: "nouuid@example.com", password: "secret-pass" });
    expect(res.status).toBe(201);
    expect((await userRow("nouuid@example.com")).tokens[0].uuid).toBe("unknown");
  });

  test("BLOCK_CREATE_ACCOUNT (read at startup) blocks creation with 403", async () => {
    ctx.env.createAcctBlocked = true;
    try {
      const res = await request().post("/user-service/create").send({ email: "blocked@example.com", password: "secret-pass" });
      expect(res.status).toBe(403);
      expect(res.text).toBe("Account Creation Blocked");
    } finally {
      ctx.env.createAcctBlocked = false;
    }
  });
});

describe("login and cookies", () => {
  test("login sets the access and refresh cookies with today's attributes", async () => {
    const u = await harness.createUser();
    const res = await request().post("/user-service/login").set("uuid", "b2").send({ email: u.email, password: u.password });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(u.email);
    const cookies = parseSetCookies(res);
    expect(Object.keys(cookies).sort()).toEqual(["access-token", "refresh-token"]);
    expect(cookies["access-token"].attributes).toEqual({
      "max-age": "1200",
      path: "/",
      expires: expect.any(String),
      httponly: true,
      samesite: "Strict",
    });
    expect(cookies["refresh-token"].attributes).toEqual({
      "max-age": String(30 * 24 * 60 * 60),
      path: "/",
      expires: expect.any(String),
      httponly: true,
      samesite: "Strict",
    });
    // SECURE_COOKIES is unset here, so no Secure attribute.
    expect(cookies["access-token"].raw).not.toMatch(/;\s*Secure/i);

    const access = jwtPayload(cookies["access-token"].value);
    expect(Object.keys(access).sort()).toEqual(["exp", "iat", "iv", "sid", "user"]);
    expect(access.user).toEqual({ _id: u.id, email: u.email });
    expect(access.exp - access.iat).toBe(21 * 60);
    expect(access.sid).toMatch(/^[0-9a-f]{32}$/);
    const refreshPayload = jwtPayload(cookies["refresh-token"].value);
    expect(Object.keys(refreshPayload).sort()).toEqual(["_id", "exp", "iat", "iv", "sid", "time"]);
    expect(refreshPayload.exp - refreshPayload.iat).toBe(30 * 24 * 60 * 60 + 60);
    expect(refreshPayload.sid).toBe(access.sid);
    const row = await userRow(u.email);
    expect(row.tokens[row.tokens.length - 1].sid).toBe(access.sid);
  });

  test("wrong password and unknown email get the same 401 answer", async () => {
    const u = await harness.createUser();
    const wrong = await request().post("/user-service/login").send({ email: u.email, password: "wrong-pass" });
    expect(wrong.status).toBe(401);
    expect(wrong.text).toBe("Incorrect email or password");
    const unknown = await request().post("/user-service/login").send({ email: "nobody@example.com", password: "wrong-pass" });
    expect(unknown.status).toBe(401);
    expect(unknown.text).toBe(wrong.text);
    expect(Object.keys(unknown.headers).sort()).toEqual(Object.keys(wrong.headers).sort());
    // No cookies on failure.
    expect(wrong.headers["set-cookie"]).toBeUndefined();
  });

  test("each login adds a session; the uuid header labels it", async () => {
    const u = await harness.createUser({ uuid: "first" });
    await harness.login({ email: u.email, password: u.password, uuid: "second" });
    await request().post("/user-service/login").send({ email: u.email, password: u.password });
    const row = await userRow(u.email);
    expect(row.tokens.map((t) => t.uuid)).toEqual(["first", "second", "unknown"]);
  });

  test("a forged or garbage access token is refused", async () => {
    const u = await harness.createUser();
    const forged = jwt.sign({ user: { _id: u.id, email: u.email } }, "not-the-secret");
    expect((await me(`access-token=${forged}`)).status).toBe(401);
    expect((await me("access-token=garbage")).status).toBe(401);
  });
});

describe("access-token expiry and refresh", () => {
  test("the access token stops working after 21 minutes; the refresh cookie issues a new one", async () => {
    const u = await harness.createUser({ uuid: "exp-browser" });
    const refreshCookie = cookieFor(u.res, "refresh-token");
    expect((await me(u.cookie)).status).toBe(200);

    harness.useFakeDate(Date.now() + 20 * MINUTE);
    expect((await me(u.cookie)).status).toBe(200);
    jest.useRealTimers();

    harness.useFakeDate(Date.now() + 22 * MINUTE);
    const expired = await me(u.cookie);
    expect(expired.status).toBe(401);
    expect(expired.text).toBe("Error Authenticating");

    const res = await refresh(refreshCookie, "exp-browser");
    expect(res.status).toBe(201);
    expect(res.text).toBe("");
    const cookies = parseSetCookies(res);
    expect(Object.keys(cookies).sort()).toEqual(["access-token", "refresh-token"]);
    expect((await me(cookieHeader(res))).status).toBe(200);
  });

  test("refresh without a cookie, with garbage, or after 30 days is refused", async () => {
    const u = await harness.createUser();
    expect((await refresh("")).status).toBe(401);
    expect((await refresh("refresh-token=garbage")).status).toBe(401);
    harness.useFakeDate(Date.now() + 31 * 24 * 60 * MINUTE);
    const res = await refresh(cookieFor(u.res, "refresh-token"));
    expect(res.status).toBe(401);
    expect(res.text).toBe("Error Refreshing Token");
  });

  test("refresh continues the session; the exchanged token is accepted for a minute, then reuse ends the session", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser({ uuid: "rot" });
    const sid = jwtPayload(parseSetCookies(u.res)["access-token"].value).sid;
    const first = cookieFor(u.res, "refresh-token");
    const r1 = await refresh(first, "rot");
    expect(r1.status).toBe(201);
    const second = cookieFor(r1, "refresh-token");
    expect(second).not.toBe(first);
    expect(jwtPayload(parseSetCookies(r1)["access-token"].value).sid).toBe(sid);
    let row = await userRow(u.email);
    expect(row.tokens).toHaveLength(2);
    expect(row.tokens[0].rotatedAt).toEqual(expect.any(Number));
    expect(row.tokens[1].rotatedAt).toBeUndefined();

    // Concurrent refreshes from several requests: the exchanged token still
    // works for a short while.
    expect((await refresh(first, "rot")).status).toBe(201);
    jest.useRealTimers();

    // Later, presenting it again means it was copied: the session ends.
    harness.useFakeDate(t0 + 2 * MINUTE);
    const reuse = await refresh(first, "rot");
    expect(reuse.status).toBe(401);
    row = await userRow(u.email);
    expect(row.tokens.filter((t) => t.sid === sid)).toEqual([]);
    expect((await refresh(second, "rot")).status).toBe(401);
    expect((await me(cookieHeader(r1))).status).toBe(401);
  });

  test("rotated tokens of a session are pruned once their grace period is over", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser({ uuid: "chain" });
    let cookie = cookieFor(u.res, "refresh-token");
    for (let i = 1; i <= 4; i++) {
      jest.useRealTimers();
      harness.useFakeDate(t0 + i * 20 * MINUTE);
      const res = await refresh(cookie, "chain");
      expect(res.status).toBe(201);
      cookie = cookieFor(res, "refresh-token");
    }
    const row = await userRow(u.email);
    // The live token and the one exchanged last (kept to detect its reuse).
    expect(row.tokens).toHaveLength(2);
  });

  test("refreshing prunes sessions of the same uuid older than an hour before the presented one", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser({ uuid: "prune" });
    const other = await harness.login({ email: u.email, password: u.password, uuid: "other-device" });
    jest.useRealTimers();

    harness.useFakeDate(t0 + 2 * 60 * MINUTE);
    const later = await harness.login({ email: u.email, password: u.password, uuid: "prune" });
    expect((await userRow(u.email)).tokens).toHaveLength(3);
    const res = await refresh(cookieFor(later.res, "refresh-token"), "prune");
    expect(res.status).toBe(201);
    // Pruning is done before the response.
    const row = await userRow(u.email);
    expect(row.tokens).toHaveLength(3);
    expect(row.tokens.map((t) => t.uuid).sort()).toEqual(["other-device", "prune", "prune"]);
    // The pruned first session no longer refreshes; the other device does.
    expect((await refresh(cookieFor(u.res, "refresh-token"), "prune")).status).toBe(401);
    expect((await refresh(cookieFor(other.res, "refresh-token"), "other-device")).status).toBe(201);
  });

  test("without a uuid header nothing is pruned by uuid", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser();
    await request().post("/user-service/login").send({ email: u.email, password: u.password });
    jest.useRealTimers();
    harness.useFakeDate(t0 + 3 * 60 * MINUTE);
    const late = await request().post("/user-service/login").send({ email: u.email, password: u.password });
    expect((await refresh(cookieFor(late, "refresh-token"))).status).toBe(201);
    await new Promise((r) => setTimeout(r, 200));
    expect((await userRow(u.email)).tokens).toHaveLength(4);
  });
});

describe("logout and logout-all", () => {
  test("logout removes only the presented session and clears the cookies", async () => {
    const u = await harness.createUser({ uuid: "a" });
    const other = await harness.login({ email: u.email, password: u.password, uuid: "b" });
    const res = await request().post("/user-service/logout").set("Cookie", u.cookie);
    expect(res.status).toBe(200);
    const cleared = parseSetCookies(res);
    expect(Object.keys(cleared).sort()).toEqual(["access-token", "refresh-token"]);
    for (const c of Object.values(cleared)) {
      expect(c.value).toBe("j:{}");
      expect(c.attributes["max-age"]).toBe("0");
    }
    expect((await refresh(cookieFor(u.res, "refresh-token"), "a")).status).toBe(401);
    expect((await refresh(other.cookie, "b")).status).toBe(201);
    expect((await userRow(u.email)).tokens.map((t) => t.uuid)).toEqual(["b", "b"]);
  });

  test("logout ends the session's access token at once; other sessions keep working", async () => {
    const u = await harness.createUser({ uuid: "a" });
    const other = await harness.login({ email: u.email, password: u.password, uuid: "b" });
    await request().post("/user-service/logout").set("Cookie", u.cookie);
    expect((await me(u.cookie)).status).toBe(401);
    expect((await request().get("/file-service/list").set("Cookie", u.cookie)).status).toBe(401);
    expect((await uploadFile(u.cookie, { name: "late.txt", data: Buffer.from("x") })).status).toBe(401);
    expect((await me(other.cookie)).status).toBe(200);
  });

  test("logout also ends the access tokens refreshed in the session and its video token", async () => {
    const u = await harness.createUser({ uuid: "a" });
    const refreshed = await refresh(cookieFor(u.res, "refresh-token"), "a");
    const cookie = cookieHeader(refreshed);
    const video = await request().get("/file-service/download/access-token-stream-video").set("Cookie", cookie).set("uuid", "a");
    const up = await uploadFile(cookie, { name: "v.mp4", data: Buffer.alloc(64, 1) });
    const stream = () => getBinary(`/file-service/stream-video/${up.body._id}`, cookieHeader(video)).set("Range", "bytes=0-15");
    expect((await stream()).status).toBe(206);
    // Logging out with the original access cookie and the new refresh cookie.
    const res = await request().post("/user-service/logout").set("Cookie", `${u.cookie.split(";")[0]}; ${cookieFor(refreshed, "refresh-token")}`);
    expect(res.status).toBe(200);
    expect((await me(cookie)).status).toBe(401);
    expect((await stream()).status).toBe(401);
    const row = await userRow(u.email);
    expect(row.tokens).toEqual([]);
    expect(row.tempTokens).toEqual([]);
  });

  test("logout without an access token is a 401 that also clears cookies", async () => {
    const res = await request().post("/user-service/logout");
    expect(res.status).toBe(401);
    expect(Object.keys(parseSetCookies(res)).sort()).toEqual(["access-token", "refresh-token"]);
  });

  test("logout-all revokes every refresh, video and access token at once", async () => {
    const u = await harness.createUser({ uuid: "a" });
    const other = await harness.login({ email: u.email, password: u.password, uuid: "b" });
    const video = await request()
      .get("/file-service/download/access-token-stream-video")
      .set("Cookie", other.cookie)
      .set("uuid", "b");
    const videoCookie = cookieHeader(video);
    const up = await uploadFile(u.cookie, { name: "v.mp4", data: Buffer.alloc(64, 1) });
    expect(
      (await getBinary(`/file-service/stream-video/${up.body._id}`, videoCookie).set("Range", "bytes=0-15")).status
    ).toBe(206);

    const res = await request().post("/user-service/logout-all").set("Cookie", u.cookie);
    expect(res.status).toBe(200);
    const row = await userRow(u.email);
    expect(row.tokens).toEqual([]);
    expect(row.tempTokens).toEqual([]);
    expect((await refresh(other.cookie, "b")).status).toBe(401);
    expect((await refresh(cookieFor(u.res, "refresh-token"), "a")).status).toBe(401);
    expect(
      (await getBinary(`/file-service/stream-video/${up.body._id}`, videoCookie).set("Range", "bytes=0-15")).status
    ).toBe(401);
    expect((await me(other.cookie)).status).toBe(401);
    expect((await me(u.cookie)).status).toBe(401);
    expect(row.tokensValidAfter).toEqual(expect.any(Number));
    // Signing in again works.
    const again = await harness.login({ email: u.email, password: u.password });
    expect((await me(again.cookie)).status).toBe(200);
  });
});

describe("change password", () => {
  test("keeps files decryptable, revokes other sessions, issues a new session", async () => {
    const u = await harness.createUser({ uuid: "a" });
    const other = await harness.login({ email: u.email, password: u.password, uuid: "b" });
    const data = Buffer.from("survives a password change");
    const up = await uploadFile(u.cookie, { name: "keep.txt", data });
    const before = await userRow(u.email);

    const res = await request()
      .patch("/user-service/change-password")
      .set("Cookie", u.cookie)
      .set("uuid", "a")
      .send({ oldPassword: u.password, newPassword: "brand-new-pass" });
    expect(res.status).toBe(200);
    expect(Object.keys(parseSetCookies(res)).sort()).toEqual(["access-token", "refresh-token"]);

    const after = await userRow(u.email);
    expect(after.password).not.toBe(before.password);
    expect(after.publicKey).not.toBe(before.publicKey);
    expect(after.privateKey).not.toBe(before.privateKey);
    expect(userDataKey(after, process.env.KEY).equals(userDataKey(before, process.env.KEY))).toBe(true);
    expect(typeof after.passwordLastModified).toBe("number");
    expect(after.tokens.map((t) => t.uuid)).toEqual(["a"]);

    expect((await refresh(other.cookie, "b")).status).toBe(401);
    expect((await me(other.cookie)).status).toBe(401);
    expect((await me(u.cookie)).status).toBe(401);
    expect((await me(cookieHeader(res))).status).toBe(200);

    const download = await getBinary(`/file-service/download/${up.body._id}`, cookieHeader(res));
    expect(download.body.equals(data)).toBe(true);
    expect((await harness.login({ email: u.email, password: u.password })).res.status).toBe(401);
    expect((await harness.login({ email: u.email, password: "brand-new-pass" })).res.status).toBe(200);
  });

  test("wrong old password is a 401 and changes nothing", async () => {
    const u = await harness.createUser();
    const before = await userRow(u.email);
    const res = await request()
      .patch("/user-service/change-password")
      .set("Cookie", u.cookie)
      .send({ oldPassword: "not-my-password", newPassword: "brand-new-pass" });
    expect(res.status).toBe(401);
    expect(res.text).toBe("User information is incorrect");
    const after = await userRow(u.email);
    expect(after.password).toBe(before.password);
    expect(after.tokens).toHaveLength(1);
  });
});

describe("sessions issued by myDrive 4.0.x (tokens without a session id)", () => {
  test("their access token keeps working after the upgrade", async () => {
    const u = await harness.createUser();
    const legacy = await legacySession(u);
    expect((await me(legacy.access)).status).toBe(200);
  });

  test("their refresh token is exchanged for a pair with a session id, and is then single-use", async () => {
    const t0 = Date.now();
    harness.useFakeDate(t0);
    const u = await harness.createUser();
    const legacy = await legacySession(u, "legacy");
    const res = await refresh(legacy.refresh, "legacy");
    expect(res.status).toBe(201);
    const sid = jwtPayload(parseSetCookies(res)["access-token"].value).sid;
    expect(sid).toMatch(/^[0-9a-f]{32}$/);
    expect((await me(cookieHeader(res))).status).toBe(200);
    const row = await userRow(u.email);
    expect(row.tokens.filter((t) => t.sid === sid)).toHaveLength(2);
    jest.useRealTimers();
    harness.useFakeDate(t0 + 2 * MINUTE);
    expect((await refresh(legacy.refresh, "legacy")).status).toBe(401);
    expect((await me(cookieHeader(res))).status).toBe(401);
  });

  test("logout-all and a password change refuse their access tokens at once", async () => {
    const u = await harness.createUser();
    const legacy = await legacySession(u);
    await request().post("/user-service/logout-all").set("Cookie", u.cookie);
    expect((await me(legacy.access)).status).toBe(401);

    const v = await harness.createUser();
    const legacyV = await legacySession(v);
    const change = await request()
      .patch("/user-service/change-password")
      .set("Cookie", v.cookie)
      .send({ oldPassword: v.password, newPassword: "brand-new-pass" });
    expect(change.status).toBe(200);
    expect((await me(legacyV.access)).status).toBe(401);
  });

  test("a single logout removes their refresh token", async () => {
    const u = await harness.createUser();
    const legacy = await legacySession(u, "legacy");
    const res = await request().post("/user-service/logout").set("Cookie", `${legacy.access}; ${legacy.refresh}`);
    expect(res.status).toBe(200);
    expect((await refresh(legacy.refresh, "legacy")).status).toBe(401);
    expect((await me(u.cookie)).status).toBe(200);
  });
});

describe("email flows while EMAIL_VERIFICATION is off", () => {
  test("send-password-reset is refused with 403", async () => {
    const u = await harness.createUser();
    const res = await request().patch("/user-service/send-password-reset").send({ email: u.email });
    expect(res.status).toBe(403);
    expect(res.text).toBe("Email Verification Not Enabled");
  });

  test("resend-verify-email is refused with 403", async () => {
    const u = await harness.createUser();
    const res = await request().patch("/user-service/resend-verify-email").set("Cookie", u.cookie);
    expect(res.status).toBe(403);
  });
});

describe("route authentication table (real routers)", () => {
  const OBJECT_ID = "5f7e5d8d1f962d5a0f5e8a9e";
  const routes = () => {
    const out = [];
    for (const name of ["user-router", "file-router", "folder-router"]) {
      const router = harness.distRequire(`express-routers/${name}`).default;
      for (const layer of router.stack) {
        if (!layer.route) continue;
        for (const method of Object.keys(layer.route.methods)) {
          out.push(`${method.toUpperCase()} ${layer.route.path}`);
        }
      }
    }
    return out;
  };

  // How each route authenticates today. Any route added, removed or changed
  // must be reflected here deliberately.
  const EXPECTED = {
    "GET /user-service/user": "access",
    "GET /user-service/user-detailed": "access",
    "POST /user-service/login": "none",
    "POST /user-service/logout": "access",
    "POST /user-service/logout-all": "access",
    "POST /user-service/create": "none",
    "POST /user-service/get-token": "refresh",
    "PATCH /user-service/change-password": "access",
    "PATCH /user-service/resend-verify-email": "access",
    "PATCH /user-service/verify-email": "none",
    "PATCH /user-service/reset-password": "none",
    "PATCH /user-service/send-password-reset": "none",
    "GET /file-service/thumbnail/:id": "access",
    "GET /file-service/full-thumbnail/:id": "access",
    "GET /file-service/public/download/:id/:tempToken": "none",
    "GET /file-service/public/info/:id/:tempToken": "none",
    "GET /file-service/info/:id": "access",
    "GET /file-service/quick-list": "access",
    "GET /file-service/storage-usage": "access",
    "GET /file-service/list": "access",
    "GET /file-service/download/access-token-stream-video": "access",
    "GET /file-service/stream-video/:id": "video",
    "DELETE /file-service/remove-stream-video-token": "video",
    "GET /file-service/download/:id": "access",
    "GET /file-service/suggested-list": "access",
    "PATCH /file-service/make-public/:id": "access",
    "PATCH /file-service/make-one/:id": "access",
    "PATCH /file-service/rename": "access",
    "PATCH /file-service/move": "access",
    "PATCH /file-service/move-multi": "access",
    "PATCH /file-service/trash": "access",
    "PATCH /file-service/trash-multi": "access",
    "PATCH /file-service/restore": "access",
    "PATCH /file-service/restore-multi": "access",
    "PATCH /file-service/remove-link/:id": "access",
    "DELETE /file-service/remove": "access",
    "DELETE /file-service/remove-multi": "access",
    "POST /file-service/upload": "access",
    "GET /folder-service/info/:id": "access",
    "GET /folder-service/list": "access",
    "GET /folder-service/move-folder-list": "access",
    "GET /folder-service/download-zip": "access",
    "PATCH /folder-service/rename": "access",
    "PATCH /folder-service/move": "access",
    "PATCH /folder-service/trash": "access",
    "PATCH /folder-service/restore": "access",
    "DELETE /folder-service/remove": "access",
    "DELETE /folder-service/empty-trash": "access",
    "POST /folder-service/create": "access",
    "POST /folder-service/upload": "access",
  };

  test("the routers expose exactly the expected routes, in this order", () => {
    expect(routes()).toEqual(Object.keys(EXPECTED));
  });

  const concrete = (route) => route.replace(/:id/g, OBJECT_ID).replace(/:tempToken/g, "sometoken");
  const send = (route, cookie) => {
    const [method, path] = route.split(" ");
    const req = request()[method.toLowerCase()](concrete(path));
    if (cookie) req.set("Cookie", cookie);
    return req.send({});
  };

  test.each(Object.entries(EXPECTED).filter(([, kind]) => kind !== "none"))(
    "%s refuses a request without credentials (%s)",
    async (route) => {
      const res = await send(route);
      expect(res.status).toBe(401);
    }
  );

  test.each(Object.entries(EXPECTED).filter(([, kind]) => kind === "access"))(
    "%s refuses an expired access token",
    async (route) => {
      const u = await harness.createUser();
      harness.useFakeDate(Date.now() + 22 * MINUTE);
      const res = await send(route, u.cookie);
      expect(res.status).toBe(401);
    }
  );

  test.each(Object.entries(EXPECTED).filter(([, kind]) => kind === "none"))(
    "%s answers without credentials (not 401 for lack of auth)",
    async (route) => {
      const res = await send(route);
      // Validation or lookup failures are fine; the point is that no
      // authentication middleware stands in front of these routes.
      expect(res.text).not.toBe("Error Authenticating");
      expect(res.text).not.toBe("Error Refreshing Token");
    }
  );

  test("video routes do not accept the normal access token", async () => {
    const u = await harness.createUser();
    for (const route of Object.keys(EXPECTED).filter((r) => EXPECTED[r] === "video")) {
      expect((await send(route, u.cookie)).status).toBe(401);
    }
  });
});

describe("removed routes", () => {
  test("DELETE /file-service/remove/token-video/:id no longer exists", async () => {
    const u = await harness.createUser();
    const res = await request().delete(`/file-service/remove/token-video/${"5f7e5d8d1f962d5a0f5e8a9e"}`).set("Cookie", u.cookie);
    expect(res.status).toBe(404);
  });
});
