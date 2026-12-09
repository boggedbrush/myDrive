import { AsyncLocalStorage } from "async_hooks";
import fs from "fs";
import { Pool, PoolClient, PoolConfig, QueryResultRow, types } from "pg";

// bigint columns (sizes, epoch milliseconds) as numbers: every value stored
// is below 2^53, as it was in MongoDB's doubles.
types.setTypeParser(types.builtins.INT8, (value) => Number(value));

/** A startup setting that cannot be used: the server does not start. */
export class DatabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigError";
  }
}

const SSL_OFF = ["", "false", "0", "no", "off", "disable"];
const SSL_VERIFY = ["true", "1", "yes", "on", "require", "verify-full"];
const SSL_NO_VERIFY = ["no-verify"];

/**
 * DATABASE_SSL: "verify" (TLS, the server certificate is checked), "no-verify"
 * (TLS without the check) or "off". Any other value stops the start: a typo
 * must not silently mean a plaintext connection.
 */
export const sslMode = (value = process.env.DATABASE_SSL) => {
  const ssl = (value || "").trim().toLowerCase();
  if (SSL_OFF.includes(ssl)) return "off" as const;
  if (SSL_VERIFY.includes(ssl)) return "verify" as const;
  if (SSL_NO_VERIFY.includes(ssl)) return "no-verify" as const;
  throw new DatabaseConfigError(
    `DATABASE_SSL=${value} is not understood. Use true (TLS, certificate verified), ` +
      "no-verify (TLS, certificate not verified) or false (no TLS)."
  );
};

/** The TLS parameters of a connection string (sslmode, ssl, ...), if any. */
const urlSslParameters = (connectionString: string) => {
  try {
    const { searchParams } = new URL(connectionString);
    return [...searchParams.keys()].filter((key) => /^ssl/i.test(key));
  } catch {
    return [];
  }
};

/**
 * A duration in seconds from the environment (decimals allowed, 0 = no
 * limit), as milliseconds.
 */
export const secondsSetting = (name: string, defaultSeconds: number) => {
  const raw = (process.env[name] || "").trim();
  if (raw === "") return Math.round(defaultSeconds * 1000);
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new DatabaseConfigError(
      `${name}=${raw} is not a number of seconds (0 or more; 0 means no limit)`
    );
  }
  return Math.round(seconds * 1000);
};

/**
 * Time limits of the server's database connections (seconds; 0 = none):
 *
 *   DATABASE_CONNECT_TIMEOUT_SECONDS (10): opening a connection.
 *   DATABASE_STATEMENT_TIMEOUT_SECONDS (300): one statement. Generous, so
 *     that operations on very large folder trees complete.
 *   DATABASE_LOCK_TIMEOUT_SECONDS (60): waiting for a lock, e.g. while
 *     another request of the same user changes their folder tree.
 *   DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_SECONDS (60): a transaction left
 *     open without a statement running; the server ends that connection.
 *
 * A request that runs into one of them fails (500) and the connection pool
 * carries on. Schema migrations and the import tool switch the statement,
 * lock and idle limits off for their own work.
 */
export const timeoutSettings = () => ({
  connectionTimeoutMillis: secondsSetting("DATABASE_CONNECT_TIMEOUT_SECONDS", 10),
  statement_timeout: secondsSetting("DATABASE_STATEMENT_TIMEOUT_SECONDS", 300),
  lock_timeout: secondsSetting("DATABASE_LOCK_TIMEOUT_SECONDS", 60),
  idle_in_transaction_session_timeout: secondsSetting(
    "DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_SECONDS",
    60
  ),
});

/**
 * Connection settings: DATABASE_URL, or the standard libpq variables
 * (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE) when it is not set.
 *
 * TLS for a database on another machine: DATABASE_SSL=true verifies the
 * server certificate against the system CAs, or against DATABASE_SSL_CA (a
 * PEM file) when given. DATABASE_SSL=no-verify encrypts without checking
 * the certificate (only for a trusted network). TLS can instead be set with
 * sslmode=... in DATABASE_URL (node-postgres then takes it from the URL and
 * ignores DATABASE_SSL), so setting both is refused.
 */
export const poolConfig = (): PoolConfig => {
  const ssl = sslMode();
  const config: PoolConfig = {
    max: Number(process.env.DATABASE_POOL_SIZE) || 10,
    application_name: "mydrive",
    ...timeoutSettings(),
    // Queries here are small and frequent; JIT compilation (on by default
    // in PostgreSQL) costs more than it saves, notably on the recursive
    // folder-tree queries whose cost the planner overestimates.
    options: "-c jit=off",
  };
  if (process.env.DATABASE_URL) {
    config.connectionString = process.env.DATABASE_URL;
    const urlSsl = urlSslParameters(process.env.DATABASE_URL);
    if (ssl !== "off" && urlSsl.length) {
      throw new DatabaseConfigError(
        `TLS is set both by DATABASE_SSL and by ${urlSsl.join(", ")} in DATABASE_URL; ` +
          "the URL would win. Set it in one place only."
      );
    }
  }
  if (ssl !== "off") {
    config.ssl = {
      rejectUnauthorized: ssl === "verify",
      ...(process.env.DATABASE_SSL_CA
        ? { ca: fs.readFileSync(process.env.DATABASE_SSL_CA, "utf8") }
        : {}),
    };
  }
  return config;
};

/**
 * A client checked out of a pool, with an error listener for as long as it
 * is out. node-postgres reports a connection that breaks while checked out
 * (server restart, terminated backend, idle-in-transaction timeout) as an
 * "error" event on the client; without a listener that event is an uncaught
 * exception, which stops the process. Here it marks the client broken: the
 * statement in progress (or the next one) fails, and release() discards
 * the connection instead of returning it to the pool.
 */
export const checkout = async (from: Pool) => {
  const client = await from.connect();
  const state = { broken: false, released: false };
  const onError = (error: Error) => {
    state.broken = true;
    console.error("PostgreSQL connection error (client in use):", error.message);
  };
  client.on("error", onError);
  return {
    client,
    get broken() {
      return state.broken;
    },
    markBroken: () => {
      state.broken = true;
    },
    release: () => {
      if (state.released) return;
      state.released = true;
      if (state.broken) {
        // Discarded: the listener stays, for anything the dying connection
        // still reports.
        client.release(true);
      } else {
        client.off("error", onError);
        client.release();
      }
    },
  };
};

/** Turns off the statement, lock and idle limits for this session. */
export const disableTimeouts = async (client: PoolClient, local = false) => {
  const scope = local ? "SET LOCAL" : "SET";
  await client.query(
    `${scope} statement_timeout = 0; ${scope} lock_timeout = 0; ${scope} idle_in_transaction_session_timeout = 0`
  );
};

/** Back to the limits the connection was opened with. */
export const restoreTimeouts = async (client: PoolClient) => {
  await client.query(
    "RESET statement_timeout; RESET lock_timeout; RESET idle_in_transaction_session_timeout"
  );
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
  const checkedOut = await checkout(getPool());
  const { client } = checkedOut;
  const state: TransactionState = { client, open: true };
  try {
    await client.query("BEGIN");
    const result = await currentTransaction.run(state, fn);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      checkedOut.markBroken();
    }
    throw error;
  } finally {
    // Work started inside fn that outlives it (it should not) must not use
    // a client that is back in the pool.
    state.open = false;
    checkedOut.release();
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
