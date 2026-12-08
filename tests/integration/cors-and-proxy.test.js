/**
 * Deployment settings read at startup: a CORS_ORIGINS allow-list (the
 * default, without it, is same-origin only: see http-surface.test.js), and
 * the default TRUST_PROXY (unset: X-Forwarded-For is not believed, so a
 * client cannot dodge a rate limit by sending one).
 */
const harness = require("../utils/harness");

Object.assign(process.env, {
  CORS_ORIGINS: "https://app.example.com, https://other.example.com/",
  RATE_LIMIT_ENABLED: "true",
  RATE_LIMIT_LOGIN: "2",
});

const { request } = harness;
let user;

beforeAll(async () => {
  await harness.startApp();
  user = await harness.createUser();
});

describe("CORS_ORIGINS", () => {
  test.each(["https://app.example.com", "https://other.example.com"])(
    "%s may call the API with credentials",
    async (origin) => {
      const res = await request().get("/user-service/user").set("Origin", origin).set("Cookie", user.cookie);
      expect(res.status).toBe(200);
      expect(res.headers["access-control-allow-origin"]).toBe(origin);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
    }
  );

  test("a preflight from a listed origin is approved", async () => {
    const res = await request()
      .options("/user-service/login")
      .set("Origin", "https://app.example.com")
      .set("Access-Control-Request-Method", "PATCH")
      .set("Access-Control-Request-Headers", "uuid,content-type");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("https://app.example.com");
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["access-control-allow-headers"]).toBe("uuid,content-type");
  });

  test("any other origin is not allowed", async () => {
    const res = await request().get("/user-service/user").set("Origin", "https://evil.example").set("Cookie", user.cookie);
    // Without Access-Control-Allow-Origin the browser keeps the response
    // from the page (cors() still adds Allow-Credentials, which is inert).
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("TRUST_PROXY unset", () => {
  test("X-Forwarded-For does not give a client a fresh rate-limit counter", async () => {
    const statuses = [];
    for (let i = 1; i <= 3; i++) {
      const res = await request()
        .post("/user-service/login")
        .set("X-Forwarded-For", `198.51.100.${i}`)
        .send({ email: user.email, password: "wrong-pass" });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([401, 401, 429]);
  });
});
