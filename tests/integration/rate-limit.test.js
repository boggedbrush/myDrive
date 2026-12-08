/**
 * Rate limits on the credential and public endpoints (other test files run
 * with RATE_LIMIT_ENABLED=false). Limits are lowered through RATE_LIMIT_*,
 * and TRUST_PROXY=1 lets each test act as its own client through
 * X-Forwarded-For, which is also what is checked for the proxy setting.
 * Users are created from a client address of their own for the same reason.
 */
const harness = require("../utils/harness");

Object.assign(process.env, {
  RATE_LIMIT_ENABLED: "true",
  RATE_LIMIT_LOGIN: "3",
  RATE_LIMIT_ACCOUNT: "2",
  RATE_LIMIT_EMAIL: "2",
  RATE_LIMIT_REFRESH: "3",
  RATE_LIMIT_PUBLIC: "3",
  TRUST_PROXY: "1",
});

const { request } = harness;
let clientCounter = 0;
const newClient = () => `203.0.113.${++clientCounter}`;

beforeAll(async () => {
  await harness.startApp();
});

/** A user created from a client of its own, so no other limit is touched. */
const createUser = async () => {
  const email = `rl-user-${Math.random().toString(36).slice(2)}@example.com`;
  const password = "password1234";
  const res = await request().post("/user-service/create").set("X-Forwarded-For", newClient()).send({ email, password });
  expect(res.status).toBe(201);
  return { email, password, cookie: harness.cookieHeader(res) };
};

const login = (client, body) =>
  request().post("/user-service/login").set("X-Forwarded-For", client).send(body);

describe("login", () => {
  test("failed logins are limited per client; the 429 says how long to wait", async () => {
    const client = newClient();
    for (let i = 0; i < 3; i++) {
      expect((await login(client, { email: "nobody@example.com", password: "wrong-pass" })).status).toBe(401);
    }
    const limited = await login(client, { email: "nobody@example.com", password: "wrong-pass" });
    expect(limited.status).toBe(429);
    expect(limited.text).toBe("Too many requests. Please wait up to 15 minutes and try again.");
    expect(limited.headers["retry-after"]).toMatch(/^\d+$/);
    expect(limited.headers["ratelimit-limit"]).toBe("3");
    expect(limited.headers["ratelimit-remaining"]).toBe("0");
  });

  test("a correct password is refused too while the client is limited", async () => {
    const user = await createUser();
    const client = newClient();
    for (let i = 0; i < 3; i++) await login(client, { email: user.email, password: "wrong-pass" });
    expect((await login(client, { email: user.email, password: user.password })).status).toBe(429);
  });

  test("successful logins are not counted", async () => {
    const user = await createUser();
    const client = newClient();
    for (let i = 0; i < 5; i++) {
      expect((await login(client, { email: user.email, password: user.password })).status).toBe(200);
    }
  });

  test("other clients are not affected", async () => {
    const client = newClient();
    for (let i = 0; i < 4; i++) await login(client, { email: "x@example.com", password: "wrong-pass" });
    expect((await login(client, { email: "x@example.com", password: "wrong-pass" })).status).toBe(429);
    expect((await login(newClient(), { email: "x@example.com", password: "wrong-pass" })).status).toBe(401);
  });
});

describe("other limited endpoints", () => {
  test("account creation", async () => {
    const client = newClient();
    const create = (i) =>
      request().post("/user-service/create").set("X-Forwarded-For", client).send({ email: `rl-${client}-${i}@example.com`, password: "secret-pass" });
    expect((await create(1)).status).toBe(201);
    expect((await create(2)).status).toBe(201);
    const limited = await create(3);
    expect(limited.status).toBe(429);
    expect(limited.text).toBe("Too many requests. Please wait up to 60 minutes and try again.");
  });

  test("password reset and email verification share one limit", async () => {
    const client = newClient();
    const statuses = [];
    statuses.push((await request().patch("/user-service/send-password-reset").set("X-Forwarded-For", client).send({ email: "a@example.com" })).status);
    statuses.push((await request().patch("/user-service/verify-email").set("X-Forwarded-For", client).send({ emailToken: "x" })).status);
    statuses.push((await request().patch("/user-service/reset-password").set("X-Forwarded-For", client).send({ passwordToken: "x", password: "abcdefgh" })).status);
    expect(statuses[0]).not.toBe(429);
    expect(statuses[1]).not.toBe(429);
    expect(statuses[2]).toBe(429);
  });

  test("token refresh", async () => {
    const user = await createUser();
    const client = newClient();
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await request().post("/user-service/get-token").set("X-Forwarded-For", client).set("Cookie", "refresh-token=garbage")).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
    // A real refresh from another client is not affected.
    const ok = await request().post("/user-service/get-token").set("X-Forwarded-For", newClient()).set("Cookie", user.cookie);
    expect(ok.status).toBe(201);
  });

  test("public link info and download", async () => {
    const user = await createUser();
    const up = await harness.uploadFile(user.cookie, { name: "pub.txt", data: Buffer.from("public") });
    const make = await request().patch(`/file-service/make-public/${up.body._id}`).set("Cookie", user.cookie);
    const client = newClient();
    const statuses = [];
    for (const kind of ["info", "download", "download", "info"]) {
      statuses.push((await request().get(`/file-service/public/${kind}/${up.body._id}/${make.body.token}`).set("X-Forwarded-For", client)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  test("authenticated routes are not limited", async () => {
    const user = await createUser();
    for (let i = 0; i < 10; i++) {
      expect((await request().get("/user-service/user").set("Cookie", user.cookie)).status).toBe(200);
    }
  });
});
