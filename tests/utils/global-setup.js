/**
 * Provides one PostgreSQL server for the whole run. Each test file uses its
 * own database on it (see test-env.js), so files stay isolated from each
 * other.
 *
 * With MYDRIVE_TEST_DATABASE_URL set (e.g. a service container in CI, or a
 * developer's own server), that server is used: the URL's user must be
 * allowed to create databases, and the URL's database is only used to create
 * and drop the per-file ones. Otherwise a throwaway server is started (see
 * postgres-server.js).
 */
const { Client } = require("pg");
const { startTestPostgres } = require("./postgres-server");

module.exports = async () => {
  if (process.env.MYDRIVE_TEST_DATABASE_URL) {
    const client = new Client({ connectionString: process.env.MYDRIVE_TEST_DATABASE_URL });
    await client.connect();
    await client.end();
    return;
  }
  const server = await startTestPostgres();
  globalThis.__MYDRIVE_TEST_POSTGRES__ = server;
  // Inherited by the Jest workers, which are started after global setup.
  process.env.MYDRIVE_TEST_DATABASE_URL = server.url;
};
