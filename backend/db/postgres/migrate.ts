import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Pool } from "pg";
import { checkout, disableTimeouts, restoreTimeouts } from "./pool";

/**
 * Schema migrations: the .sql files in backend/db/migrations, applied in the
 * order of the number their name starts with (0001_..., 0002_...), each in
 * its own transaction. Applied versions are recorded in schema_migrations
 * with a checksum of the file.
 *
 * A session-level advisory lock is held for the whole run, so several
 * server processes starting at once apply each migration exactly once: the
 * others wait, then find it applied. The server's statement and lock time
 * limits do not apply here: a migration on a large database, or waiting for
 * another process's migration, may take longer.
 */
export const MIGRATIONS_DIR = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "backend",
  "db",
  "migrations"
);

// Arbitrary constant identifying the migration lock.
const MIGRATION_LOCK = "7340925168214539001";

export type Migration = {
  version: number;
  name: string;
  sql: string;
  checksum: string;
};

export const readMigrations = (dir = MIGRATIONS_DIR): Migration[] => {
  const migrations = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .map((file) => {
      const match = /^(\d+)_(.+)\.sql$/.exec(file);
      if (!match) {
        throw new Error(`Migration file name must be NNNN_name.sql: ${file}`);
      }
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      return {
        version: Number(match[1]),
        name: match[2],
        sql,
        checksum: crypto.createHash("sha256").update(sql).digest("hex"),
      };
    })
    .sort((a, b) => a.version - b.version);
  migrations.forEach((migration, index) => {
    if (index && migration.version === migrations[index - 1].version) {
      throw new Error(`Two migrations have version ${migration.version}`);
    }
  });
  return migrations;
};

/** Applies the pending migrations. Returns the versions it applied. */
export const migrate = async (
  pool: Pool,
  migrations: Migration[] = readMigrations(),
  log: (message: string) => void = console.log
) => {
  const checkedOut = await checkout(pool);
  const { client } = checkedOut;
  const applied: number[] = [];
  try {
    await disableTimeouts(client);
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version    integer PRIMARY KEY,
          name       text NOT NULL,
          checksum   text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )`);
      const { rows } = await client.query<{
        version: number;
        name: string;
        checksum: string;
      }>("SELECT version, name, checksum FROM schema_migrations");
      const done = new Map(rows.map((row) => [row.version, row]));
      const known = new Set(migrations.map((m) => m.version));

      const unknown = rows.filter((row) => !known.has(row.version));
      if (unknown.length) {
        throw new Error(
          `The database has schema version ${Math.max(
            ...unknown.map((row) => row.version)
          )}, which this version of myDrive does not know: it was used by a newer myDrive. Run that version, or restore a backup made before the upgrade.`
        );
      }

      for (const migration of migrations) {
        const previous = done.get(migration.version);
        if (previous) {
          if (previous.checksum !== migration.checksum) {
            throw new Error(
              `Migration ${migration.version} (${migration.name}) was changed after it was applied to this database`
            );
          }
          continue;
        }
        log(`Applying database migration ${migration.version} (${migration.name})`);
        await client.query("BEGIN");
        try {
          await client.query(migration.sql);
          await client.query(
            "INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
            [migration.version, migration.name, migration.checksum]
          );
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
        applied.push(migration.version);
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]);
    }
    await restoreTimeouts(client);
  } catch (error) {
    // Whatever failed, the connection may still hold the lock or the
    // session settings: it is not reused.
    checkedOut.markBroken();
    throw error;
  } finally {
    checkedOut.release();
  }
  return applied;
};
