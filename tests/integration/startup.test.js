/**
 * Server start (dist-backend/server/server-start.js) and the database:
 * - while PostgreSQL cannot be reached the server waits, retrying with a
 *   clear log line, and accepts no requests,
 * - once it can be reached, the migrations run and then the server listens,
 * - if it stays unreachable, the server gives up with a clear error and
 *   exit code 1 (for the process manager / Docker restart policy),
 * - credentials from the database URL never appear in the log.
 *
 * Each case runs the real start script in a child process.
 */
const crypto = require("crypto");
const net = require("net");
const path = require("path");
const { spawn } = require("child_process");
const { Client } = require("pg");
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

/** Starts the server; collects its output; resolves `exited` with the code. */
const startServer = (env) => {
  const child = spawn(process.execPath, [START], {
    env: { ...process.env, NODE_ENV: "test", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (d) => (output.stdout += d));
  child.stderr.on("data", (d) => (output.stderr += d));
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, output, exited };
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

test("PostgreSQL unreachable: the server retries, logs it, gives up with exit code 1", async () => {
  const dbPort = await freePort(); // nothing listens there
  const httpPort = await freePort();
  const { output, exited } = startServer({
    DATABASE_URL: `postgres://someone:pw-not-to-be-logged@127.0.0.1:${dbPort}/mydrive`,
    DATABASE_WAIT_SECONDS: "2",
    HTTP_PORT: String(httpPort),
  });
  const code = await exited;
  expect(code).toBe(1);
  expect(output.stdout).toContain(`Waiting for PostgreSQL at 127.0.0.1:${dbPort}/mydrive (attempt 1)`);
  expect(output.stderr).toContain(
    `Could not prepare the database: Could not connect to PostgreSQL at 127.0.0.1:${dbPort}/mydrive within 2 s`
  );
  expect(output.stdout + output.stderr).not.toContain("pw-not-to-be-logged");
  expect(output.stdout).not.toMatch(/Server Running On/);
}, 30000);

test("PostgreSQL ready later: no requests are accepted before the migrations ran", async () => {
  // The database does not exist yet: connections are refused until it is
  // created.
  const name = `mydrive_start_${crypto.randomBytes(5).toString("hex")}`;
  databases.push(name);
  const httpPort = await freePort();
  const { output, exited } = startServer({
    DATABASE_URL: databaseUrl(name),
    DATABASE_WAIT_SECONDS: "60",
    HTTP_PORT: String(httpPort),
  });
  await harness.waitFor(() => output.stdout.includes("(attempt 2)"), 20000);
  expect(await canConnect(httpPort)).toBe(false);

  await adminQuery(`CREATE DATABASE ${name}`);
  await harness.waitFor(() => /Server Running On/.test(output.stdout), 30000, 50);
  expect(output.stdout).toContain(`PostgreSQL at 127.0.0.1:${new URL(databaseUrl(name)).port}/${name} is ready`);
  expect(output.stdout).toContain("Applying database migration 1 (initial_schema)");
  expect(output.stdout.indexOf("Applying database migration")).toBeLessThan(output.stdout.search(/Server Running On/));

  const client = new Client({ connectionString: databaseUrl(name) });
  await client.connect();
  try {
    const { rows } = await client.query("SELECT version FROM schema_migrations");
    expect(rows.map((r) => r.version)).toContain(1);
  } finally {
    await client.end();
  }
  const res = await fetch(`http://127.0.0.1:${httpPort}/user-service/user`);
  expect(res.status).toBe(401);

  children[children.length - 1].kill("SIGTERM");
  await exited;
}, 60000);
