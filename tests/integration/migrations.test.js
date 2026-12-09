/**
 * The schema migration runner (backend/db/postgres/migrate.ts) that every
 * server start runs before accepting requests:
 * - on an empty database it applies every migration and records it,
 * - on a migrated database it changes nothing,
 * - several servers starting at once apply each migration exactly once,
 * - a failing migration leaves nothing half-applied,
 * - it refuses a database migrated by a newer version, or a migration file
 *   changed after it was applied.
 */
const crypto = require("crypto");
const { Pool } = require("pg");
const harness = require("../utils/harness");

const { migrate, readMigrations } = harness.distRequire("db/postgres/migrate");
const { databaseUrl, adminQuery } = global.__MYDRIVE_TEST_DB__;

const pools = [];
const databases = [];

/** A new empty database and a pool on it. */
const freshDatabase = async (poolSize = 2) => {
  const name = `mydrive_migrate_${crypto.randomBytes(5).toString("hex")}`;
  await adminQuery(`CREATE DATABASE ${name}`);
  databases.push(name);
  return { name, pool: newPool(name, poolSize) };
};
const newPool = (name, max = 2) => {
  const pool = new Pool({ connectionString: databaseUrl(name), max });
  // Idle connections are ended when the database is dropped.
  pool.on("error", () => {});
  pools.push(pool);
  return pool;
};
const silent = () => {};

afterAll(async () => {
  for (const pool of pools) await pool.end();
  for (const name of databases) await adminQuery(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
});

const tables = async (pool) =>
  (
    await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    )
  ).rows.map((r) => r.table_name);

const recorded = async (pool) =>
  (await pool.query("SELECT version, name, checksum FROM schema_migrations ORDER BY version")).rows;

const migration = (version, name, sql) => ({
  version,
  name,
  sql,
  checksum: crypto.createHash("sha256").update(sql).digest("hex"),
});

test("the migration files are numbered NNNN_name.sql without gaps", () => {
  const migrations = readMigrations();
  expect(migrations.length).toBeGreaterThan(0);
  migrations.forEach((m, i) => expect(m.version).toBe(i + 1));
  expect(migrations[0].name).toBe("initial_schema");
});

test("an empty database gets every migration, recorded with its checksum", async () => {
  const { pool } = await freshDatabase();
  const migrations = readMigrations();
  const applied = await migrate(pool, migrations, silent);
  expect(applied).toEqual(migrations.map((m) => m.version));
  expect(await tables(pool)).toEqual(
    ["files", "folders", "refresh_tokens", "schema_migrations", "thumbnails", "users", "video_tokens"]
  );
  expect(await recorded(pool)).toEqual(
    migrations.map((m) => ({ version: m.version, name: m.name, checksum: m.checksum }))
  );
});

test("a migrated database is left as it is", async () => {
  const { pool } = await freshDatabase();
  await migrate(pool, undefined, silent);
  const before = await pool.query("SELECT version, applied_at FROM schema_migrations ORDER BY version");
  const logged = [];
  expect(await migrate(pool, undefined, (m) => logged.push(m))).toEqual([]);
  expect(logged).toEqual([]);
  const after = await pool.query("SELECT version, applied_at FROM schema_migrations ORDER BY version");
  expect(after.rows).toEqual(before.rows);
});

test("servers starting at the same time apply each migration exactly once", async () => {
  const { name } = await freshDatabase();
  // Six "servers", each with its own pool, as separate processes would be.
  const starters = Array.from({ length: 6 }, () => newPool(name, 1));
  const results = await Promise.all(starters.map((pool) => migrate(pool, undefined, silent)));
  const versions = readMigrations().map((m) => m.version);
  expect(results.flat().sort((a, b) => a - b)).toEqual(versions);
  expect(results.filter((r) => r.length > 0)).toHaveLength(1);
  expect((await recorded(starters[0])).map((r) => r.version)).toEqual(versions);
});

test("a later migration is applied on top of the earlier ones", async () => {
  const { pool } = await freshDatabase();
  const base = readMigrations();
  await migrate(pool, base, silent);
  const next = migration(base.length + 1, "add_example", "CREATE TABLE example_added (id integer)");
  expect(await migrate(pool, [...base, next], silent)).toEqual([next.version]);
  expect(await tables(pool)).toContain("example_added");
});

test("a migration that fails is rolled back completely and stops the start", async () => {
  const { pool } = await freshDatabase();
  const base = readMigrations();
  await migrate(pool, base, silent);
  const broken = migration(
    base.length + 1,
    "broken",
    "CREATE TABLE half_done (id integer); SELECT * FROM no_such_table;"
  );
  await expect(migrate(pool, [...base, broken], silent)).rejects.toThrow(/no_such_table/);
  expect(await tables(pool)).not.toContain("half_done");
  expect((await recorded(pool)).map((r) => r.version)).toEqual(base.map((m) => m.version));
  // The lock was released: the next start can run.
  expect(await migrate(pool, base, silent)).toEqual([]);
});

test("a database migrated by a newer myDrive is refused", async () => {
  const { pool } = await freshDatabase();
  const base = readMigrations();
  const future = migration(base.length + 1, "future", "CREATE TABLE from_the_future (id integer)");
  await migrate(pool, [...base, future], silent);
  await expect(migrate(pool, base, silent)).rejects.toThrow(
    new RegExp(`schema version ${future.version}, which this version of myDrive does not know`)
  );
});

test("a migration file changed after it was applied is refused", async () => {
  const { pool } = await freshDatabase();
  const base = readMigrations();
  await migrate(pool, base, silent);
  const changed = base.map((m, i) => (i === 0 ? migration(m.version, m.name, m.sql + "\n-- edited\n") : m));
  await expect(migrate(pool, changed, silent)).rejects.toThrow(/was changed after it was applied/);
});

test("the server's test database was migrated by the same runner", async () => {
  // test-env.js gives this file a database; the harness migrates it at start.
  await harness.startApp();
  const rows = await harness.db.query("SELECT version FROM schema_migrations ORDER BY version");
  expect(rows.map((r) => r.version)).toEqual(readMigrations().map((m) => m.version));
});

test("every foreign key has an index that finds the referencing rows", async () => {
  // Deleting (or changing the key of) a referenced row makes PostgreSQL look
  // up the rows that reference it; without an index on the referencing
  // columns, that is a scan of the whole referencing table each time (e.g.
  // of every file for each thumbnail deleted).
  const { pool } = await freshDatabase();
  await migrate(pool, undefined, silent);
  const { rows } = await pool.query(`
    SELECT c.conname, c.conrelid::regclass::text AS table_name,
           (SELECT array_agg(a.attname::text ORDER BY a.attname)
              FROM pg_attribute a
             WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) AS columns,
           EXISTS (
             SELECT 1 FROM pg_index i
              WHERE i.indrelid = c.conrelid
                AND (SELECT array_agg(k ORDER BY k)
                       FROM unnest((i.indkey::int2[])[0:cardinality(c.conkey) - 1]) AS k)
                    = (SELECT array_agg(k ORDER BY k) FROM unnest(c.conkey) AS k)
           ) AS indexed
      FROM pg_constraint c
     WHERE c.contype = 'f'
     ORDER BY 1`);
  expect(rows.length).toBeGreaterThanOrEqual(8);
  expect(rows.filter((row) => !row.indexed)).toEqual([]);

  // The thumbnail reference in particular, as the foreign key's ON DELETE
  // SET NULL action queries it.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL enable_seqscan = off");
    const plan = await client.query(
      "EXPLAIN UPDATE files SET thumbnail_id = NULL WHERE thumbnail_id = '0123456789abcdef01234567'"
    );
    expect(plan.rows.map((r) => r["QUERY PLAN"]).join("\n")).toContain("files_thumbnail_idx");
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
