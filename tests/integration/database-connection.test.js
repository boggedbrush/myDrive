/**
 * The server's database connections:
 * - a connection that breaks while a request uses it (server restart,
 *   terminated backend, idle-in-transaction timeout) fails that request
 *   with a 500; the process keeps running and the next request works,
 * - time limits (connect, statement, lock, idle in transaction) are set on
 *   every connection, from DATABASE_*_TIMEOUT_SECONDS; running into one is
 *   an ordinary error, and schema migrations are not subject to them,
 * - DATABASE_SSL accepts only known values: anything else stops the start
 *   instead of silently connecting without TLS.
 */
const path = require("path");
const { spawn } = require("child_process");
const { Client } = require("pg");
const harness = require("../utils/harness");

// Short limits, so the tests run into them quickly.
Object.assign(process.env, {
  DATABASE_STATEMENT_TIMEOUT_SECONDS: "2",
  DATABASE_LOCK_TIMEOUT_SECONDS: "1",
  DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_SECONDS: "0.5",
});

const pool = harness.distRequire("db/postgres/pool");
const { migrate } = harness.distRequire("db/postgres/migrate");

let ctx;
let user;
const uncaught = [];
const onUncaught = (error) => uncaught.push(error);

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser();
  process.on("uncaughtException", onUncaught);
});

afterAll(() => {
  process.off("uncaughtException", onUncaught);
});

beforeEach(() => {
  uncaught.length = 0;
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A separate connection of the test, outside the app's pool. */
const withClient = async (fn) => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
};

/** The advisory lock the app takes for the user's folder tree. */
const TREE_LOCK = "SELECT pg_advisory_lock(hashtextextended($1, 0))";
const TREE_UNLOCK = "SELECT pg_advisory_unlock(hashtextextended($1, 0))";
const treeKey = () => `mydrive:tree:${user.id}`;

/** pid of the app connection that waits for a lock, once there is one. */
const waitingPid = () =>
  harness.waitFor(async () => {
    const rows = await ctx.db.query(
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND application_name = 'mydrive'`
    );
    return rows[0] && rows[0].pid;
  }, 5000, 5);

const createFolder = (name) =>
  harness.request().post("/folder-service/create").set("Cookie", user.cookie).send({ name, parent: "/" });

test("every connection gets the time limits", async () => {
  const settings = await pool.query(
    `SELECT current_setting('statement_timeout') AS statement,
            current_setting('lock_timeout') AS lock,
            current_setting('idle_in_transaction_session_timeout') AS idle,
            current_setting('jit') AS jit`
  );
  expect(settings.rows[0]).toEqual({ statement: "2s", lock: "1s", idle: "500ms", jit: "off" });
  expect(pool.poolConfig().connectionTimeoutMillis).toBe(10000);
});

test("a connection terminated in the middle of a request: 500, and the next request works", async () => {
  await withClient(async (client) => {
    await client.query(TREE_LOCK, [treeKey()]);
    // .then() sends the request (supertest sends nothing until then).
    const pending = createFolder("terminated").then((res) => res);
    try {
      const pid = await waitingPid();
      await ctx.db.query("SELECT pg_terminate_backend($1)", [pid]);
    } finally {
      await client.query(TREE_UNLOCK, [treeKey()]);
    }
    expect((await pending).status).toBe(500);
  });
  await sleep(100);
  expect(uncaught).toEqual([]);
  const next = await createFolder("after the termination");
  expect(next.status).toBe(201);
  expect(await ctx.db.findFolder({ owner: user.id, name: "terminated" })).toBeNull();
});

test("a connection that breaks while a transaction does other work fails that transaction only", async () => {
  const result = await pool
    .transaction(async () => {
      const { rows } = await pool.query("SELECT pg_backend_pid() AS pid");
      await ctx.db.query("SELECT pg_terminate_backend($1)", [rows[0].pid]);
      await sleep(200);
      return pool.query("SELECT 1");
    })
    .then(
      () => "committed",
      (error) => `failed: ${error.message}`
    );
  expect(result).toMatch(/^failed: /);
  await sleep(100);
  expect(uncaught).toEqual([]);
  expect((await pool.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
});

test("a transaction left idle too long is ended by the server without stopping the process", async () => {
  const result = await pool
    .transaction(async () => {
      await pool.query("SELECT 1");
      await sleep(1000);
      return pool.query("SELECT 1");
    })
    .then(
      () => "committed",
      () => "failed"
    );
  expect(result).toBe("failed");
  await sleep(100);
  expect(uncaught).toEqual([]);
  expect((await createFolder("after the idle timeout")).status).toBe(201);
});

test("a statement over the limit fails, the pool carries on", async () => {
  await expect(pool.transaction(() => pool.query("SELECT pg_sleep(3)"))).rejects.toThrow(
    /statement timeout/
  );
  await expect(pool.query("SELECT pg_sleep(3)")).rejects.toThrow(/statement timeout/);
  expect((await pool.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
});

test("a request waiting too long for a lock fails with 500; once free, it works", async () => {
  await withClient(async (client) => {
    await client.query(TREE_LOCK, [treeKey()]);
    try {
      const res = await createFolder("lock timeout");
      expect(res.status).toBe(500);
    } finally {
      await client.query(TREE_UNLOCK, [treeKey()]);
    }
  });
  expect(uncaught).toEqual([]);
  expect((await createFolder("lock timeout")).status).toBe(201);
});

test("migrations are not subject to the lock limit (another server may be migrating)", async () => {
  const MIGRATION_LOCK = "7340925168214539001";
  await withClient(async (client) => {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    const migrating = migrate(pool.getPool(), undefined, () => {});
    await sleep(1500);
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]);
    expect(await migrating).toEqual([]);
  });
  // The connection's own limits are back afterwards.
  const { rows } = await pool.query("SELECT current_setting('lock_timeout') AS lock");
  expect(rows[0].lock).toBe("1s");
});

describe("settings", () => {
  const saved = {};
  const set = (values) => {
    for (const [key, value] of Object.entries(values)) {
      if (!(key in saved)) saved[key] = process.env[key];
      process.env[key] = value;
    }
  };
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) process.env[key] = value;
    for (const key of Object.keys(saved)) delete saved[key];
  });

  test("DATABASE_SSL: known spellings", () => {
    for (const value of ["", "false", "0", "off", "disable"]) {
      set({ DATABASE_SSL: value });
      expect(pool.poolConfig().ssl).toBeUndefined();
    }
    for (const value of ["true", "TRUE", "1", "yes", "on", "require", "verify-full"]) {
      set({ DATABASE_SSL: value });
      expect(pool.poolConfig().ssl).toEqual({ rejectUnauthorized: true });
    }
    set({ DATABASE_SSL: "no-verify" });
    expect(pool.poolConfig().ssl).toEqual({ rejectUnauthorized: false });
  });

  test("DATABASE_SSL: an unknown value is refused", () => {
    for (const value of ["ture", "verify", "prefer", "allow"]) {
      set({ DATABASE_SSL: value });
      expect(() => pool.poolConfig()).toThrow(`DATABASE_SSL=${value} is not understood`);
    }
  });

  test("DATABASE_SSL together with sslmode in DATABASE_URL is refused", () => {
    set({ DATABASE_SSL: "true", DATABASE_URL: "postgres://u:p@db.example.com/mydrive?sslmode=disable" });
    expect(() => pool.poolConfig()).toThrow(/TLS is set both by DATABASE_SSL and by sslmode in DATABASE_URL/);
    set({ DATABASE_SSL: "", DATABASE_URL: "postgres://u:p@db.example.com/mydrive?sslmode=verify-full" });
    expect(pool.poolConfig().ssl).toBeUndefined();
  });

  test("time limits: defaults, overrides, 0 = none, invalid values refused", () => {
    set({
      DATABASE_CONNECT_TIMEOUT_SECONDS: "",
      DATABASE_STATEMENT_TIMEOUT_SECONDS: "",
      DATABASE_LOCK_TIMEOUT_SECONDS: "",
      DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_SECONDS: "",
    });
    expect(pool.timeoutSettings()).toEqual({
      connectionTimeoutMillis: 10000,
      statement_timeout: 300000,
      lock_timeout: 60000,
      idle_in_transaction_session_timeout: 60000,
    });
    set({ DATABASE_STATEMENT_TIMEOUT_SECONDS: "0", DATABASE_LOCK_TIMEOUT_SECONDS: "2.5" });
    expect(pool.timeoutSettings()).toMatchObject({ statement_timeout: 0, lock_timeout: 2500 });
    set({ DATABASE_LOCK_TIMEOUT_SECONDS: "soon" });
    expect(() => pool.timeoutSettings()).toThrow("DATABASE_LOCK_TIMEOUT_SECONDS=soon is not a number of seconds");
  });

  test("the server does not start with an unknown DATABASE_SSL", async () => {
    const START = path.join(__dirname, "..", "..", "dist-backend", "server", "server-start.js");
    const child = spawn(process.execPath, [START], {
      env: { ...process.env, NODE_ENV: "test", DATABASE_SSL: "yes-please", HTTP_PORT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    const code = await new Promise((resolve) => child.on("exit", resolve));
    expect(code).toBe(1);
    expect(output).toContain("DATABASE_SSL=yes-please is not understood");
    expect(output).not.toMatch(/Server Running On/);
  }, 30000);
});
