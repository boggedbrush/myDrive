/**
 * Production-mode HTTP surface: the served SPA shell, static assets, the
 * catch-all SPA fallback (registered only when NODE_ENV=production), and
 * Secure cookies (SECURE_COOKIES=true). Requires the frontend build in
 * dist-frontend (npm test builds it first if it is missing).
 */
const fs = require("fs");
const path = require("path");
const harness = require("../utils/harness");

// Both are read once when the server module loads.
process.env.NODE_ENV = "production";
process.env.SECURE_COOKIES = "true";

const DIST_FRONTEND = path.join(__dirname, "..", "..", "dist-frontend");
const { request } = harness;
let indexHtml;

beforeAll(async () => {
  const indexPath = path.join(DIST_FRONTEND, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error("dist-frontend/index.html is missing: run npm run build:frontend (npm test does this)");
  }
  indexHtml = fs.readFileSync(indexPath, "utf8");
  await harness.startApp();
});

// helmet 8 headers (see http-surface.test.js); the CSP is checked below.
const SECURITY_HEADERS = {
  "x-dns-prefetch-control": "off",
  "x-frame-options": "SAMEORIGIN",
  "strict-transport-security": "max-age=15552000; includeSubDomains",
  "x-download-options": "noopen",
  "x-content-type-options": "nosniff",
  "x-xss-protection": "0",
  "cross-origin-opener-policy": "same-origin",
  "origin-agent-cluster": "?1",
  "referrer-policy": "no-referrer",
  "x-permitted-cross-domain-policies": "none",
};

describe("SPA shell", () => {
  test("GET / serves index.html through the fallback, with helmet headers and a CSP that allows its inline script", async () => {
    const res = await request().get("/");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers).toMatchObject(SECURITY_HEADERS);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    const csp = res.headers["content-security-policy"];
    expect(csp).toBeDefined();
    // The one inline script of index.html is allowed by hash, not by 'unsafe-inline'.
    const inline = [...indexHtml.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    expect(inline).toHaveLength(1);
    const hash = require("crypto").createHash("sha256").update(inline[0][1]).digest("base64");
    expect(csp).toContain(`script-src 'self' 'sha256-${hash}';`);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-/);
    expect(csp).not.toContain("upgrade-insecure-requests");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("public, max-age=0");
    expect(res.text).toBe(indexHtml);
  });

  test("client-side routes fall back to index.html", async () => {
    for (const p of ["/folder/5f7e5d8d1f962d5a0f5e8a9e", "/settings", "/public-download/abc/def", "/a/b/c.d"]) {
      const res = await request().get(p);
      expect({ p, status: res.status }).toEqual({ p, status: 200 });
      expect(res.text).toBe(indexHtml);
    }
  });

  test("index.html is also served directly as a static file", async () => {
    const res = await request().get("/index.html");
    expect(res.status).toBe(200);
    expect(res.text).toBe(indexHtml);
  });

  test("built assets are served statically with their content type", async () => {
    const asset = fs.readdirSync(path.join(DIST_FRONTEND, "assets")).find((f) => f.endsWith(".js"));
    const res = await request().get(`/assets/${asset}`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(res.headers).toMatchObject(SECURITY_HEADERS);
  });

  test("unknown API paths get a JSON 404 for every method, never index.html", async () => {
    for (const method of ["get", "post", "delete"]) {
      for (const p of ["/file-service/does-not-exist", "/user-service/x/y", "/folder-service/remove-all"]) {
        const res = await request()[method](p);
        expect({ method, p, status: res.status }).toEqual({ method, p, status: 404 });
        expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
        expect(res.body).toEqual({ error: "Not Found" });
      }
    }
  });

  test("a client route that only starts like an API prefix still gets index.html", async () => {
    const res = await request().get("/file-services");
    expect(res.status).toBe(200);
    expect(res.text).toBe(indexHtml);
  });

  test("API routes still win over the fallback", async () => {
    const res = await request().get("/user-service/user");
    expect(res.status).toBe(401);
    expect(res.text).toBe("Error Authenticating");
  });
});

describe("cookies with SECURE_COOKIES=true", () => {
  test("login cookies are Secure, HttpOnly, SameSite=Strict", async () => {
    const user = await harness.createUser();
    const cookies = harness.parseSetCookies(user.res);
    for (const name of ["access-token", "refresh-token"]) {
      expect(cookies[name].attributes).toMatchObject({ secure: true, httponly: true, samesite: "Strict", path: "/" });
    }
  });
});
