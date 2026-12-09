import { AsyncLocalStorage } from "async_hooks";
import fs from "fs";
import { Pool, PoolClient, PoolConfig, QueryResultRow, types } from "pg";

// bigint columns (sizes, epoch milliseconds) as numbers: every value stored
// is below 2^53, as it was in MongoDB's doubles.
types.setTypeParser(types.builtins.INT8, (value) => Number(value));

/**
 * Connection settings: DATABASE_URL, or the standard libpq variables
 * (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE) when it is not set.
 *
 * TLS for a database on another machine: DATABASE_SSL=true verifies the
 * server certificate against the system CAs, or against DATABASE_SSL_CA (a
 * PEM file) when given. DATABASE_SSL=no-verify encrypts without checking
 * the certificate (only for a trusted network).
 */
export const poolConfig = (): PoolConfig => {
  const config: PoolConfig = {
    max: Number(process.env.DATABASE_POOL_SIZE) || 10,
    application_name: "mydrive",
  };
  if (process.env.DATABASE_URL) {
    config.connectionString = process.env.DATABASE_URL;
  }
  const ssl = (process.env.DATABASE_SSL || "").toLowerCase();
  if (ssl === "true" || ssl === "no-verify") {
    config.ssl = {
      rejectUnauthorized: ssl === "true",
      ...(process.env.DATABASE_SSL_CA
        ? { ca: fs.readFileSync(process.env.DATABASE_SSL_CA, "utf8") }
        : {}),
    };
  }
  return config;
};

let pool: Pool | null = null;

export const getPool = () => {
  if (!pool) {
    pool = new Pool(poolConfig());
    // An idle connection that the server closed (restart, network): the
    // pool drops it and opens a new one when needed.
    pool.on("error", (error) => {
      console.error("PostgreSQL connection error (idle client):", error.message);
    });
  }
  return pool;
};

export const closePool = async () => {
  const current = pool;
  pool = null;
  if (current) await current.end();
};

type TransactionState = { client: PoolClient; open: boolean };

/**
 * The transaction the current async call chain runs in (see transaction()).
 * Data-access functions use it implicitly, so a service can run several of
 * them in one transaction without passing a client around.
 */
const currentTransaction = new AsyncLocalStorage<TransactionState>();

/** Runs one statement, in the current transaction if there is one. */
export const query = async <R extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
) => {
  const state = currentTransaction.getStore();
  if (state?.open) return state.client.query<R>(text, params);
  return getPool().query<R>(text, params);
};

export const inTransaction = () => !!currentTransaction.getStore()?.open;

/**
 * Runs fn in a transaction (READ COMMITTED) and commits, or rolls back when
 * it throws. Nested calls join the enclosing transaction.
 */
export const transaction = async <T>(fn: () => Promise<T>): Promise<T> => {
  if (inTransaction()) return fn();
  const client = await getPool().connect();
  const state: TransactionState = { client, open: true };
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await currentTransaction.run(state, fn);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      broken = true;
    }
    throw error;
  } finally {
    // Work started inside fn that outlives it (it should not) must not use
    // a client that is back in the pool.
    state.open = false;
    client.release(broken);
  }
};

/**
 * Locks that serialize work on one user's data across every server process
 * sharing the database. They are transaction-scoped advisory locks: held
 * until the transaction ends, re-entrant within it.
 */
export const lockKey = (scope: "tree" | "refresh", userID: string) =>
  `mydrive:${scope}:${userID}`;

export const takeLock = async (key: string) => {
  await query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
};

/**
 * Runs fn in a transaction that holds the user's tree lock: every operation
 * that reads the folder tree or trash state, decides, and writes (move,
 * trash, restore, upload into a folder, claim for deletion, ...) runs under
 * it, so no other such operation of the same user, in this or another
 * server process, can change what was checked before the write.
 */
export const withUserTransaction = <T>(
  userID: string | { toString(): string },
  fn: () => Promise<T>
) =>
  transaction(async () => {
    await takeLock(lockKey("tree", String(userID)));
    return fn();
  });
