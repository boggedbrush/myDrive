import { getPool, poolConfig } from "./pool";
import { migrate } from "./migrate";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** host:port/database of the configured server, without credentials. */
export const describeDatabase = () => {
  const config = poolConfig();
  try {
    if (config.connectionString) {
      const url = new URL(config.connectionString);
      return `${url.hostname || "localhost"}:${url.port || 5432}${url.pathname}`;
    }
  } catch {
    return "(DATABASE_URL could not be parsed)";
  }
  return `${process.env.PGHOST || "localhost"}:${process.env.PGPORT || 5432}/${
    process.env.PGDATABASE || process.env.PGUSER || ""
  }`;
};

/**
 * Waits until PostgreSQL accepts connections (it may still be starting, e.g.
 * right after `docker compose up`), retrying for DATABASE_WAIT_SECONDS
 * (default 120) before giving up.
 */
export const waitForDatabase = async ({
  timeoutMs = (Number(process.env.DATABASE_WAIT_SECONDS) || 120) * 1000,
  log = console.log,
}: { timeoutMs?: number; log?: (message: string) => void } = {}) => {
  const deadline = Date.now() + timeoutMs;
  const target = describeDatabase();
  for (let attempt = 1; ; attempt++) {
    try {
      await getPool().query("SELECT 1");
      if (attempt > 1) log(`PostgreSQL at ${target} is ready`);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (Date.now() >= deadline) {
        throw new Error(
          `Could not connect to PostgreSQL at ${target} within ${Math.round(
            timeoutMs / 1000
          )} s: ${message}`
        );
      }
      log(
        `Waiting for PostgreSQL at ${target} (attempt ${attempt}): ${message}`
      );
      await sleep(Math.min(5000, 250 * 2 ** Math.min(attempt, 5)));
    }
  }
};

/**
 * Called before the server accepts requests: waits for the database and
 * brings its schema up to date.
 */
export const prepareDatabase = async (
  options: { timeoutMs?: number; log?: (message: string) => void } = {}
) => {
  await waitForDatabase(options);
  await migrate(getPool(), undefined, options.log);
};

export default prepareDatabase;
