/**
 * PostgreSQL for local development (`npm run dev` starts it): a cluster kept
 * in .local-data/postgres, listening on 127.0.0.1, with the binaries of the
 * embedded-postgres devDependency (or a local installation, see
 * tests/utils/postgres-server.js). Point the backend at it in
 * backend/config/.env.development:
 *
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5433/mydrive
 *
 * The port is DEV_DATABASE_PORT (default 5433). Runs until interrupted.
 */
const path = require("path");
const { Client } = require("pg");
const { startTestPostgres } = require("../tests/utils/postgres-server");

const DATABASE = "mydrive";

const main = async () => {
  const port = Number(process.env.DEV_DATABASE_PORT) || 5433;
  const server = await startTestPostgres({
    dataDir: path.join(__dirname, "..", ".local-data", "postgres"),
    port,
  });
  const admin = new Client({ connectionString: server.url });
  await admin.connect();
  try {
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [DATABASE]);
    if (!rowCount) await admin.query(`CREATE DATABASE ${DATABASE}`);
  } finally {
    await admin.end();
  }
  console.log(`Development PostgreSQL running: postgres://postgres@127.0.0.1:${port}/${DATABASE}`);

  const shutdown = async () => {
    await server.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
};

main().catch((error) => {
  console.error("Unable to start development PostgreSQL:", error.message);
  process.exit(1);
});
