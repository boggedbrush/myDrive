/**
 * Starts a throwaway PostgreSQL server for the test run.
 *
 * Binaries, in this order:
 * 1. MYDRIVE_TEST_PG_BIN: a directory with initdb and postgres;
 * 2. the embedded-postgres package (a devDependency: npm install fetches the
 *    binaries for this platform, so nothing else needs to be installed);
 * 3. a local installation (pg_config --bindir, /usr/lib/postgresql/<v>/bin).
 *
 * The cluster lives in a temporary directory, listens on 127.0.0.1 on a free
 * port with trust authentication, and runs with fsync off (its data is thrown
 * away). It is removed again by stop().
 *
 * With { dataDir, port } (serverUtils/devDatabase.js) the cluster is kept in
 * dataDir instead, created there on first use, runs with the normal
 * durability settings and is left in place by stop().
 *
 * PostgreSQL refuses to run as root. When the tests run as root (a container),
 * the server runs as the system user MYDRIVE_TEST_PG_USER (default
 * "postgres", which the distribution packages create).
 */
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { Client } = require("pg");

const exe = (name) => (process.platform === "win32" ? `${name}.exe` : name);
const hasBinaries = (dir) =>
  !!dir &&
  fs.existsSync(path.join(dir, exe("initdb"))) &&
  fs.existsSync(path.join(dir, exe("postgres")));

const embeddedBinaries = () => {
  try {
    const pkg = require.resolve(
      `@embedded-postgres/${process.platform}-${process.arch}/package.json`
    );
    return path.join(path.dirname(pkg), "native", "bin");
  } catch {
    return null;
  }
};

const installedBinaries = () => {
  const candidates = [];
  try {
    candidates.push(
      execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim()
    );
  } catch {
    // not on PATH
  }
  for (const base of ["/usr/lib/postgresql", "/usr/local/opt", "/opt/homebrew/opt"]) {
    if (!fs.existsSync(base)) continue;
    const versions = fs
      .readdirSync(base)
      .filter((name) => /^(postgresql@)?\d+$/.test(name))
      .sort((a, b) => Number(b.replace(/\D/g, "")) - Number(a.replace(/\D/g, "")));
    for (const version of versions) candidates.push(path.join(base, version, "bin"));
  }
  return candidates.find(hasBinaries) || null;
};

const findBinaries = () => {
  const dir =
    process.env.MYDRIVE_TEST_PG_BIN || embeddedBinaries() || installedBinaries();
  if (!hasBinaries(dir)) {
    throw new Error(
      "No PostgreSQL binaries found for the tests. Run `npm install` (it installs " +
        "embedded-postgres), set MYDRIVE_TEST_PG_BIN to a directory with initdb and " +
        "postgres, or set MYDRIVE_TEST_DATABASE_URL to a server the tests may create " +
        "databases on."
    );
  }
  return dir;
};

/** uid/gid to run as when we are root (PostgreSQL refuses root). */
const runAsIds = () => {
  if (typeof process.getuid !== "function" || process.getuid() !== 0) return {};
  const user = process.env.MYDRIVE_TEST_PG_USER || "postgres";
  try {
    const uid = Number(execFileSync("id", ["-u", user], { encoding: "utf8" }));
    const gid = Number(execFileSync("id", ["-g", user], { encoding: "utf8" }));
    return { uid, gid };
  } catch {
    throw new Error(
      `The tests run as root, and PostgreSQL refuses to run as root, but there is ` +
        `no system user "${user}" to run it as. Create one (useradd ${user}), set ` +
        `MYDRIVE_TEST_PG_USER to an existing unprivileged user, run the tests as a ` +
        `normal user, or set MYDRIVE_TEST_DATABASE_URL.`
    );
  }
};

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const run = (command, args, ids) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...ids, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve(output)
        : reject(new Error(`${path.basename(command)} failed (${code}): ${output}`))
    );
  });

const startTestPostgres = async (options = {}) => {
  const bin = findBinaries();
  const ids = runAsIds();
  const keep = !!options.dataDir;
  let dir;
  if (keep) {
    dir = path.resolve(options.dataDir);
    fs.mkdirSync(dir, { recursive: true });
  } else {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mydrive-test-pg-"));
  }
  if (ids.uid !== undefined) fs.chownSync(dir, ids.uid, ids.gid);
  const dataDir = path.join(dir, "data");

  if (!fs.existsSync(path.join(dataDir, "PG_VERSION"))) {
    await run(
      path.join(bin, exe("initdb")),
      ["-D", dataDir, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-locale", ...(keep ? [] : ["--no-sync"])],
      ids
    );
  }

  const port = options.port || (await freePort());
  const throwaway = keep
    ? []
    : ["-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off"];
  const child = spawn(
    path.join(bin, exe("postgres")),
    [
      "-D", dataDir,
      "-p", String(port),
      "-c", "listen_addresses=127.0.0.1",
      "-c", "unix_socket_directories=",
      ...throwaway,
      "-c", "max_connections=400",
      "-c", "shared_buffers=64MB",
    ],
    { ...ids, stdio: ["ignore", "ignore", "pipe"] }
  );
  let log = "";
  child.stderr.on("data", (chunk) => {
    log = (log + chunk).slice(-20000);
  });
  let exited = false;
  child.on("exit", () => (exited = true));

  const url = `postgres://postgres@127.0.0.1:${port}/postgres`;
  const deadline = Date.now() + 30000;
  for (;;) {
    if (exited) throw new Error(`PostgreSQL did not start:\n${log}`);
    const client = new Client({ connectionString: url });
    try {
      await client.connect();
      await client.end();
      break;
    } catch (error) {
      await client.end().catch(() => {});
      if (Date.now() > deadline) {
        child.kill("SIGKILL");
        throw new Error(`PostgreSQL did not accept connections: ${error.message}\n${log}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  const killOnExit = () => child.kill("SIGKILL");
  process.on("exit", killOnExit);

  const stop = async () => {
    process.off("exit", killOnExit);
    if (!exited) {
      const done = new Promise((resolve) => child.once("exit", resolve));
      // Fast shutdown: ends open connections.
      child.kill("SIGINT");
      const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
      await done;
      clearTimeout(timer);
    }
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  };

  return { url, port, stop, binaries: bin };
};

module.exports = { startTestPostgres, findBinaries };
