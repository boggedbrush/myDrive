/**
 * HTTP surface of the real app (non-production mode): security headers,
 * CORS, body-size limits, query-string array parsing, error and 404 shapes.
 * These are what an Express, helmet, cors or body-parser upgrade can change
 * silently, so each value that matters is asserted explicitly.
 * The production-only parts (SPA shell and fallback, Secure cookies) are in
 * http-surface-production.test.js.
 */
const harness = require("../utils/harness");

const { request, createFolder } = harness;
let user;

beforeAll(async () => {
  await harness.startApp();
  user = await harness.createUser({ email: "surface@example.com" });
});

// helmet 3 defaults plus cors(), as set on every response that reaches
// helmet (cors answers preflights before helmet runs).
const SECURITY_HEADERS = {
  "access-control-allow-origin": "*",
  "x-dns-prefetch-control": "off",
  "x-frame-options": "SAMEORIGIN",
  "strict-transport-security": "max-age=15552000; includeSubDomains",
  "x-download-options": "noopen",
  "x-content-type-options": "nosniff",
  "x-xss-protection": "1; mode=block",
};

// Headers that helmet 4+ adds by default; none of them is sent today.
const ABSENT_HEADERS = [
  "x-powered-by",
  "content-security-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "cross-origin-embedder-policy",
  "origin-agent-cluster",
  "referrer-policy",
  "x-permitted-cross-domain-policies",
  "access-control-allow-credentials",
];

describe("security headers", () => {
  test("on a JSON API response", async () => {
    const res = await request().get("/user-service/user").set("Cookie", user.cookie);
    expect(res.status).toBe(200);
    expect(res.headers).toMatchObject(SECURITY_HEADERS);
    for (const h of ABSENT_HEADERS) expect({ [h]: res.headers[h] }).toEqual({ [h]: undefined });
    expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(res.headers.vary).toBe("Accept-Encoding");
    expect(res.headers.etag).toMatch(/^W\/"/);
  });

  test("on an authentication failure", async () => {
    const res = await request().get("/user-service/user");
    expect(res.status).toBe(401);
    expect(res.headers).toMatchObject(SECURITY_HEADERS);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.text).toBe("Error Authenticating");
  });

  test("on a file download", async () => {
    const up = await harness.uploadFile(user.cookie, { name: "h.txt", data: Buffer.from("headers") });
    const res = await harness.getBinary(`/file-service/download/${up.body._id}`, user.cookie);
    expect(res.headers).toMatchObject(SECURITY_HEADERS);
    expect(res.headers["content-type"]).toBe("binary/octet-stream");
    expect(res.headers["content-encoding"]).toBeUndefined();
  });
});

describe("CORS", () => {
  test("a foreign origin gets a wildcard, without credentials", async () => {
    const res = await request().get("/user-service/user").set("Origin", "https://evil.example").set("Cookie", user.cookie);
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("*");
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  test("a preflight is answered by cors() before helmet, reflecting requested headers", async () => {
    const res = await request()
      .options("/user-service/login")
      .set("Origin", "https://evil.example")
      .set("Access-Control-Request-Method", "PATCH")
      .set("Access-Control-Request-Headers", "uuid,content-type");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("*");
    expect(res.headers["access-control-allow-methods"]).toBe("GET,HEAD,PUT,PATCH,POST,DELETE");
    expect(res.headers["access-control-allow-headers"]).toBe("uuid,content-type");
    expect(res.headers.vary).toBe("Access-Control-Request-Headers");
    // helmet did not run: Express's own header is still there.
    expect(res.headers["x-powered-by"]).toBe("Express");
    expect(res.headers["x-frame-options"]).toBeUndefined();
  });
});

describe("request bodies", () => {
  // A JSON body of exactly `size` bytes for the login route.
  const jsonOfSize = (size) => {
    const base = JSON.stringify({ email: "a@b.cd", password: "" });
    return JSON.stringify({ email: "a@b.cd", password: "x".repeat(size - base.length) });
  };

  test("JSON bodies up to 100 KiB (102400 bytes) are parsed", async () => {
    const body = jsonOfSize(102400);
    expect(Buffer.byteLength(body)).toBe(102400);
    const res = await request().post("/user-service/login").set("Content-Type", "application/json").send(body);
    // Parsed and validated: the password is too long for the validator.
    expect(res.status).toBe(400);
    expect(res.body.errors.map((e) => e.path)).toEqual(["password"]);
  });

  test("current behaviour: a JSON body over 100 KiB is a 500 'Server error' (not 413)", async () => {
    const res = await request().post("/user-service/login").set("Content-Type", "application/json").send(jsonOfSize(102401));
    expect(res.status).toBe(500);
    expect(res.text).toBe("Server error");
  });

  test("current behaviour: malformed JSON is a 500 'Server error' (not 400)", async () => {
    const res = await request().post("/user-service/login").set("Content-Type", "application/json").send("{bad");
    expect(res.status).toBe(500);
    expect(res.text).toBe("Server error");
  });

  test("urlencoded bodies are parsed (extended) beyond 100 KiB", async () => {
    const password = "y".repeat(200 * 1024);
    const res = await request()
      .post("/user-service/login")
      .type("form")
      .send(`email=a%40b.cd&password=${password}`);
    expect(res.status).toBe(400);
    expect(res.body.errors.map((e) => e.path)).toEqual(["password"]);
    const nested = await request()
      .post("/user-service/login")
      .type("form")
      .send("email[a]=1&password=abcdefgh");
    // Extended parsing turns email[a] into an object, which fails isString.
    expect(nested.status).toBe(400);
    expect(nested.body.errors[0]).toMatchObject({ path: "email", msg: "Email must be a string" });
  });
});

describe("query-string arrays", () => {
  let folders;

  beforeAll(async () => {
    const parent = await createFolder(user.cookie, "qs-parent");
    folders = {
      parent,
      x: await createFolder(user.cookie, "X", parent._id),
      y: await createFolder(user.cookie, "Y", parent._id),
      z: await createFolder(user.cookie, "Z", parent._id),
    };
  });

  const moveList = (qs) =>
    request().get(`/folder-service/move-folder-list?parent=${folders.parent._id}&${qs}`).set("Cookie", user.cookie);

  test("folderIDs[]=a&folderIDs[]=b is parsed as an array (move-folder-list excludes both)", async () => {
    const res = await moveList(`folderIDs[]=${folders.x._id}&folderIDs[]=${folders.y._id}`);
    expect(res.status).toBe(200);
    expect(res.body.map((f) => f.name)).toEqual(["Z"]);
  });

  test("a single folderIDs[]=a is still an array", async () => {
    const res = await moveList(`folderIDs[]=${folders.x._id}`);
    expect(res.status).toBe(200);
    expect(res.body.map((f) => f.name).sort()).toEqual(["Y", "Z"]);
  });

  test("repeated folderIDs=a&folderIDs=b is an array too", async () => {
    const res = await moveList(`folderIDs=${folders.x._id}&folderIDs=${folders.z._id}`);
    expect(res.status).toBe(200);
    expect(res.body.map((f) => f.name)).toEqual(["Y"]);
  });

  test("indexed folderIDs[0]=a&folderIDs[1]=b is an array too", async () => {
    const res = await moveList(`folderIDs[0]=${folders.y._id}&folderIDs[1]=${folders.z._id}`);
    expect(res.status).toBe(200);
    expect(res.body.map((f) => f.name)).toEqual(["X"]);
  });

  test("a single folderIDs=a (no brackets) is rejected by validation", async () => {
    const res = await moveList(`folderIDs=${folders.x._id}`);
    expect(res.status).toBe(400);
    expect(res.body.errors[0]).toMatchObject({ path: "folderIDs", msg: "FolderIDs must be an array of strings", location: "query" });
  });

  test("download-zip with two bracket-array folders and files contains both", async () => {
    const a = await createFolder(user.cookie, "zipA");
    const b = await createFolder(user.cookie, "zipB");
    await harness.uploadFile(user.cookie, { name: "in-a.txt", data: Buffer.from("a"), parent: a._id });
    await harness.uploadFile(user.cookie, { name: "in-b.txt", data: Buffer.from("b"), parent: b._id });
    const f1 = await harness.uploadFile(user.cookie, { name: "f1.txt", data: Buffer.from("1") });
    const f2 = await harness.uploadFile(user.cookie, { name: "f2.txt", data: Buffer.from("2") });
    const res = await harness.getBinary(
      `/folder-service/download-zip?folderIDs[]=${a._id}&folderIDs[]=${b._id}&fileIDs[]=${f1.body._id}&fileIDs[]=${f2.body._id}`,
      user.cookie
    );
    expect(res.status).toBe(200);
    const AdmZip = require("adm-zip");
    const names = new AdmZip(res.body).getEntries().map((e) => e.entryName).sort();
    expect(names).toEqual(["f1.txt", "f2.txt", "zipA/in-a.txt", "zipB/in-b.txt"]);
  });

  // Known bug: download-zip with no ids never answers (async.queue's
  // drain() never resolves for a queue that got no tasks). This is also
  // what every request becomes if a query-parser change stops turning
  // folderIDs[]/fileIDs[] into arrays.
  test.failing("download-zip without any ids answers promptly", async () => {
    const res = await harness.getBinary("/folder-service/download-zip", user.cookie).timeout(3000);
    expect([200, 400]).toContain(res.status);
  });

  test("current behaviour: download-zip without any ids hangs with no response", async () => {
    const outcome = await harness
      .getBinary("/folder-service/download-zip", user.cookie)
      .timeout(1500)
      .then(() => "answered", (e) => e.timeout ? "timed out" : `error ${e.message}`);
    expect(outcome).toBe("timed out");
  });

  test("other query parameters arrive as strings (limit, trashMode)", async () => {
    const res = await request().get("/file-service/list?limit=1&trashMode=false&sortBy=alp_asc").set("Cookie", user.cookie);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeLessThanOrEqual(1);
  });
});

describe("error and 404 shapes", () => {
  test("unknown path: Express's default HTML 404 with its own CSP", async () => {
    const res = await request().get("/no/such/path");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["content-security-policy"]).toBe("default-src 'none'");
    expect(res.headers).toMatchObject(SECURITY_HEADERS);
    expect(res.text).toContain("<pre>Cannot GET /no/such/path</pre>");
  });

  test("unknown API method on a known path is the same 404", async () => {
    const res = await request().put("/user-service/login");
    expect(res.status).toBe(404);
    expect(res.text).toContain("<pre>Cannot PUT /user-service/login</pre>");
  });

  test("outside production there is no SPA fallback: / and client routes are 404", async () => {
    expect((await request().get("/")).status).toBe(404);
    expect((await request().get("/folder/123")).status).toBe(404);
  });

  test("validation error: 400 JSON { errors: [...] } in express-validator 7 shape", async () => {
    const res = await request().post("/user-service/login").send({ email: "x" });
    expect(res.status).toBe(400);
    expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(res.body.errors[0]).toEqual({
      type: "field",
      value: "x",
      msg: "Email must be at least 3 characters and at most 320 characters",
      path: "email",
      location: "body",
    });
  });

  test("known service errors: status code and plain-text message", async () => {
    const res = await request().get("/file-service/info/5f7e5d8d1f962d5a0f5e8a9e").set("Cookie", user.cookie);
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.text).toBe("Get File Info Not Found Error");
  });

  test("current behaviour: a malformed id is a 500 'Server error'", async () => {
    const res = await request().get("/file-service/info/not-an-id").set("Cookie", user.cookie);
    expect(res.status).toBe(500);
    expect(res.text).toBe("Server error");
  });
});

describe("compression", () => {
  test("large JSON responses are gzip-compressed when accepted", async () => {
    for (let i = 0; i < 25; i++) await createFolder(user.cookie, `compress-${i}-${"n".repeat(40)}`);
    const res = await request().get("/folder-service/list?parent=/").set("Cookie", user.cookie).set("Accept-Encoding", "gzip");
    expect(res.status).toBe(200);
    expect(res.headers["content-encoding"]).toBe("gzip");
  });
});
