/**
 * Runs before every test file (setupFilesAfterEnv).
 *
 * Gives the file a complete, self-contained backend configuration:
 * - throwaway secrets generated for this file only,
 * - its own database on the shared PostgreSQL server from global-setup.js
 *   (created before the file's tests, dropped after them),
 * - its own temporary file-storage directory, removed after the file.
 *
 * Every variable the backend reads is assigned here, most of them to "".
 * dotenv never overrides a variable that already exists, so a developer's
 * local backend/config/.env.test (if any) cannot leak into the tests.
 *
 * A test file that needs different settings (email enabled, S3 storage, ...)
 * changes process.env at its top level, before it calls harness.startApp().
 */
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Client } = require("pg");
const { runCleanups } = require("./cleanup");

const BACKEND_ENV_KEYS = require("./backend-env-keys");

const serverUrl = process.env.MYDRIVE_TEST_DATABASE_URL;
if (!serverUrl) {
  throw new Error(
    "MYDRIVE_TEST_DATABASE_URL is not set: run the tests through jest.config.js (npm test)"
  );
}

for (const key of BACKEND_ENV_KEYS) {
  process.env[key] = "";
}

const secret = () => crypto.randomBytes(24).toString("hex");
const storageDirectory = fs.mkdtempSync(
  path.join(os.tmpdir(), "mydrive-test-storage-")
);
const databaseName = `mydrive_test_${process.env.JEST_WORKER_ID}_${crypto
  .randomBytes(6)
  .toString("hex")}`;

/** URL of a database on the test server. */
const databaseUrl = (name) => {
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return url.toString();
};

const adminQuery = async (sql) => {
  const client = new Client({ connectionString: serverUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
};

Object.assign(process.env, {
  NODE_ENV: "test",
  KEY: secret(),
  PASSWORD_ACCESS: secret(),
  PASSWORD_REFRESH: secret(),
  PASSWORD_COOKIE: secret(),
  DATABASE_URL: databaseUrl(databaseName),
  DB_TYPE: "fs",
  // The backend concatenates this with file names, so it must end in "/".
  FS_DIRECTORY: storageDirectory + path.sep,
  // Rate limits would trip over the many accounts and logins the suites
  // create from one address; rate-limit.test.js turns them on.
  RATE_LIMIT_ENABLED: "false",
});

// Lets a test make further databases on the same server (migrations and
// importer tests).
global.__MYDRIVE_TEST_DB__ = { serverUrl, databaseUrl, adminQuery, databaseName };

beforeAll(async () => {
  await adminQuery(`CREATE DATABASE "${databaseName}"`);
});

afterAll(async () => {
  try {
    await runCleanups();
  } finally {
    fs.rmSync(storageDirectory, { recursive: true, force: true });
    await adminQuery(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  }
});
