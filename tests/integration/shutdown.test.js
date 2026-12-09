/**
 * Graceful shutdown of the real start script (server-start.js): on SIGTERM
 * or SIGINT the server stops accepting connections, finishes the requests
 * in progress, closes its database connections and exits with code 0.
 * Requests still running after SHUTDOWN_TIMEOUT_SECONDS are cut off (exit
 * code 1).
 */
const crypto = require("crypto");
const net = require("net");
const path = require("path");
const { spawn } = require("child_process");
const harness = require("../utils/harness");

const START = path.join(__dirname, "..", "..", "dist-backend", "server", "server-start.js");
const { databaseUrl, adminQuery } = global.__MYDRIVE_TEST_DB__;

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const children = [];
const databases = [];
afterAll(async () => {
  for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  for (const name of databases) await adminQuery(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
});

const startServer = async (env = {}) => {
  const name = `mydrive_shutdown_${crypto.randomBytes(5).toString("hex")}`;
  await adminQuery(`CREATE DATABASE ${name}`);
  databases.push(name);
  const port = await freePort();
  const child = spawn(process.execPath, [START], {
    env: { ...process.env, NODE_ENV: "test", DATABASE_URL: databaseUrl(name), HTTP_PORT: String(port), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  const output = { text: "" };
  child.stdout.on("data", (d) => (output.text += d));
  child.stderr.on("data", (d) => (output.text += d));
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  await harness.waitFor(() => /Server Running On/.test(output.text), 30000, 50);
  return { child, port, output, exited };
};

const canConnect = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });

/**
 * A login request whose body arrives in two parts: the server has a
 * request in progress until finish() sends the rest. Resolves `response`
 * with everything the server sent.
 */
const slowRequest = async (port) => {
  const body = JSON.stringify({ email: "nobody@example.com", password: "password1234" });
  const socket = net.connect(port, "127.0.0.1");
  await new Promise((resolve) => socket.on("connect", resolve));
  const chunks = [];
  socket.on("data", (c) => chunks.push(c));
  const response = new Promise((resolve) => {
    socket.on("close", () => resolve(Buffer.concat(chunks).toString()));
    socket.on("error", () => {});
  });
  socket.write(
    [
      "POST /user-service/login HTTP/1.1",
      `Host: 127.0.0.1:${port}`,
      "Content-Type: application/json",
      `Content-Length: ${body.length}`,
      "",
      body.slice(0, 10),
    ].join("\r\n")
  );
  return { finish: () => socket.write(body.slice(10)), response };
};

test.each(["SIGTERM", "SIGINT"])("%s: requests in progress finish, new connections are refused, exit 0", async (signal) => {
  const { child, port, output, exited } = await startServer();
  const request = await slowRequest(port);
  await new Promise((r) => setTimeout(r, 100));

  child.kill(signal);
  await harness.waitFor(() => output.text.includes(`${signal} received`), 10000, 20);
  expect(await canConnect(port)).toBe(false);

  request.finish();
  expect(await request.response).toMatch(/^HTTP\/1\.1 401 /);
  expect(await exited).toEqual({ code: 0, signal: null });
  expect(output.text).toContain("Server stopped");
}, 60000);

test("requests still running after SHUTDOWN_TIMEOUT_SECONDS are cut off, exit 1", async () => {
  const { child, port, output, exited } = await startServer({ SHUTDOWN_TIMEOUT_SECONDS: "0.5" });
  const request = await slowRequest(port);
  await new Promise((r) => setTimeout(r, 100));
  const start = Date.now();
  child.kill("SIGTERM");
  expect(await exited).toEqual({ code: 1, signal: null });
  expect(Date.now() - start).toBeLessThan(10000);
  expect(await request.response).toBe("");
  expect(output.text).toContain("cut off");
}, 60000);
