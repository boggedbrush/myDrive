/**
 * Test harness for the real backend.
 *
 * startApp() loads the compiled server module (dist-backend/server/server.js),
 * i.e. the same Express app, middleware order and routers that
 * server-start.js serves in production, using the configuration that
 * test-env.js placed in process.env. It listens on an ephemeral port on
 * 127.0.0.1 and is closed again after the test file.
 *
 * Stored data is checked through tests/utils/db.js (plain SQL, independent
 * of the backend's data-access code), available as ctx.db.
 */
const path = require("path");
const fs = require("fs");
const supertest = require("supertest");
const { registerCleanup } = require("./cleanup");
const db = require("./db");

const DIST = path.join(__dirname, "..", "..", "dist-backend");

const distRequire = (relativePath) => {
  const fullPath = path.join(DIST, relativePath);
  if (!fs.existsSync(fullPath + ".js")) {
    throw new Error(
      `${fullPath}.js not found: compile the backend first (npm run build:backend, done by npm test)`
    );
  }
  return require(fullPath);
};

let context = null;

const startApp = async () => {
  if (context) return context;

  const getKey = distRequire("key/get-key").default;
  await getKey();

  const { server } = distRequire("server/server").default;
  const env = distRequire("enviroment/env");
  const { prepareDatabase } = distRequire("db/postgres/startup");
  const { closePool } = distRequire("db/postgres/pool");

  // As server-start.js: wait for the database and apply the migrations
  // before accepting requests.
  await prepareDatabase({ log: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  registerCleanup(async () => {
    if (server.listening) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await closePool();
  });

  context = {
    server,
    env,
    db,
    storageDir: process.env.FS_DIRECTORY,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
  return context;
};

/**
 * A second, independent instance of the app on the same database: the
 * backend modules are loaded again (jest.isolateModules), so it has its own
 * connection pool and its own module state, as a second server process
 * would. Returns { server, request }.
 */
const startSecondInstance = async () => {
  let modules;
  jest.isolateModules(() => {
    modules = {
      getKey: distRequire("key/get-key").default,
      server: distRequire("server/server").default.server,
      pool: distRequire("db/postgres/pool"),
    };
  });
  await modules.getKey();
  const { server } = modules;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  registerCleanup(async () => {
    if (server.listening) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await modules.pool.closePool();
  });
  return { server, request: () => supertest(server) };
};

const request = () => {
  if (!context) throw new Error("startApp() has not been called");
  return supertest(context.server);
};

/** "name=value; name2=value2" from a response's Set-Cookie headers. */
const cookieHeader = (res) =>
  (res.headers["set-cookie"] || [])
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

/** Set-Cookie headers parsed into { name: { value, attributes } }. */
const parseSetCookies = (res) => {
  const result = {};
  for (const raw of res.headers["set-cookie"] || []) {
    const [pair, ...attributeParts] = raw.split(";").map((s) => s.trim());
    const index = pair.indexOf("=");
    const name = pair.slice(0, index);
    const attributes = {};
    for (const part of attributeParts) {
      const eq = part.indexOf("=");
      if (eq === -1) attributes[part.toLowerCase()] = true;
      else attributes[part.slice(0, eq).toLowerCase()] = part.slice(eq + 1);
    }
    result[name] = { value: decodeURIComponent(pair.slice(index + 1)), raw, attributes };
  }
  return result;
};

/** Merge cookies from a response into an existing Cookie header value. */
const mergeCookies = (cookie, res) => {
  const jar = new Map();
  for (const part of (cookie || "").split(";").map((s) => s.trim())) {
    if (!part) continue;
    const index = part.indexOf("=");
    jar.set(part.slice(0, index), part.slice(index + 1));
  }
  for (const [name, { value, attributes }] of Object.entries(parseSetCookies(res))) {
    if (attributes["max-age"] === "0" || (attributes.expires && new Date(attributes.expires) <= new Date())) {
      jar.delete(name);
    } else {
      jar.set(name, encodeURIComponent(value));
    }
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
};

const createUser = async ({
  email = `user-${Math.random().toString(36).slice(2)}@example.com`,
  password = "password1234",
  uuid = "test-browser-id",
} = {}) => {
  const res = await request()
    .post("/user-service/create")
    .set("uuid", uuid)
    .send({ email, password });
  if (res.status !== 201) {
    throw new Error(`create user failed: ${res.status} ${res.text}`);
  }
  return { email, password, uuid, cookie: cookieHeader(res), id: res.body.user._id, res };
};

const login = async ({ email, password, uuid = "test-browser-id" }) => {
  const res = await request()
    .post("/user-service/login")
    .set("uuid", uuid)
    .send({ email, password });
  return { res, cookie: cookieHeader(res) };
};

/** Collects the raw response body into a Buffer whatever its content type. */
const binaryParser = (res, callback) => {
  const chunks = [];
  res.on("data", (chunk) => chunks.push(chunk));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
  res.on("error", callback);
};

/** GET with the raw body as a Buffer in res.body. */
const getBinary = (url, cookie) => {
  const req = request().get(url).buffer(true).parse(binaryParser);
  if (cookie) req.set("Cookie", cookie);
  return req;
};

/**
 * Sends a GET over a raw TCP socket and returns exactly what the server
 * wrote: { statusLine, headers, body } with body = every byte after the
 * header block until the server closed the connection. Used where an HTTP
 * client would hide a framing error (more body bytes than Content-Length).
 */
const rawGet = (urlPath, headers = {}) =>
  new Promise((resolve, reject) => {
    const net = require("net");
    const { port } = context.server.address();
    const socket = net.connect(port, "127.0.0.1");
    const chunks = [];
    socket.on("connect", () => {
      const lines = [`GET ${urlPath} HTTP/1.1`, `Host: 127.0.0.1:${port}`, "Connection: close"];
      for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
      socket.write(lines.join("\r\n") + "\r\n\r\n");
    });
    socket.on("data", (c) => chunks.push(c));
    socket.on("error", reject);
    socket.on("close", () => {
      const all = Buffer.concat(chunks);
      const split = all.indexOf("\r\n\r\n");
      const head = all.subarray(0, split).toString("latin1").split("\r\n");
      const parsed = {};
      for (const line of head.slice(1)) {
        const i = line.indexOf(":");
        parsed[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim();
      }
      resolve({ statusLine: head[0], headers: parsed, body: all.subarray(split + 4) });
    });
  });

/**
 * Uploads one file the way the web client does (fields before the file,
 * size taken from the client).
 */
const uploadFile = (cookie, { name, data, parent = "/", size }) =>
  request()
    .post("/file-service/upload")
    .set("Cookie", cookie)
    .field("filename", name)
    .field("parent", parent)
    .field("currentID", `upload-${name}`)
    .field("size", String(size === undefined ? data.length : size))
    .attach("file", data, name);

/**
 * Uploads a folder the way the web client does: entries are
 * { path: "root/sub/file.txt", data: Buffer }.
 */
const uploadFolder = (cookie, entries, parent = "/") => {
  const req = request().post("/folder-service/upload").set("Cookie", cookie);
  req.field("parent", parent);
  entries.forEach((entry, index) => {
    req.field(
      "file-data",
      JSON.stringify({
        name: path.posix.basename(entry.path),
        size: entry.data.length,
        type: "application/octet-stream",
        path: entry.path,
        index,
      })
    );
  });
  req.field("total-files", String(entries.length));
  entries.forEach((entry, index) => {
    req.attach("file", entry.data, String(index));
  });
  return req;
};

const createFolder = async (cookie, name, parent = "/") => {
  const res = await request()
    .post("/folder-service/create")
    .set("Cookie", cookie)
    .send({ name, parent });
  if (res.status !== 201) {
    throw new Error(`create folder failed: ${res.status} ${res.text}`);
  }
  return res.body;
};

/** Names of the files currently in the storage directory. */
const storedFileNames = () =>
  fs.readdirSync(process.env.FS_DIRECTORY).sort();

/** The on-disk path of a stored file, from its metadata. */
const storedPathFor = (fileDoc) =>
  path.join(process.env.FS_DIRECTORY, path.basename(fileDoc.metadata.filePath));

module.exports = {
  startApp,
  startSecondInstance,
  db,
  request,
  distRequire,
  cookieHeader,
  parseSetCookies,
  mergeCookies,
  createUser,
  login,
  binaryParser,
  getBinary,
  rawGet,
  uploadFile,
  uploadFolder,
  createFolder,
  storedFileNames,
  storedPathFor,
};

/** Polls fn until it returns a truthy value (or throws after timeoutMs). */
module.exports.waitFor = async (fn, timeoutMs = 10000, intervalMs = 25) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("waitFor: timed out");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
};

/**
 * Fakes only Date (Date.now and new Date) starting at nowMs and letting it
 * advance with real time; timers stay real so I/O keeps working.
 * Undo with jest.useRealTimers().
 */
module.exports.useFakeDate = (nowMs) => {
  jest.useFakeTimers({
    now: nowMs,
    advanceTimers: true,
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
};

/** Decodes the (unverified) payload of a JWT. */
module.exports.jwtPayload = (token) =>
  JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
