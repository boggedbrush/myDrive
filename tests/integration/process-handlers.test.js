/**
 * The process-level handlers that server-start.js installs (see
 * backend/server/process-handlers.ts): an unhandled promise rejection is
 * logged and the server keeps running; an uncaught exception is logged and
 * the process exits with code 1 (to be restarted by the process manager).
 *
 * Each case runs in a child Node process, since both handlers act on the
 * whole process.
 */
const path = require("path");
const { spawnSync } = require("child_process");

const HANDLERS = path.join(__dirname, "..", "..", "dist-backend", "server", "process-handlers.js");

const runWithHandlers = (body) =>
  spawnSync(
    process.execPath,
    ["-e", `require(${JSON.stringify(HANDLERS)}).installProcessHandlers();\n${body}`],
    { encoding: "utf8", timeout: 20000, env: { PATH: process.env.PATH } }
  );

test("an unhandled rejection is logged and the process keeps running", () => {
  const result = runWithHandlers(`
    Promise.reject(new Error("forgotten rejection"));
    setTimeout(() => { console.log("still running"); process.exit(0); }, 200);
  `);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("still running");
  expect(result.stderr).toContain("Unhandled promise rejection");
  expect(result.stderr).toContain("forgotten rejection");
});

test("an uncaught exception is logged and the process exits with code 1", () => {
  const result = runWithHandlers(`
    setTimeout(() => { throw new Error("broken state"); }, 10);
    setTimeout(() => { console.log("still running"); process.exit(0); }, 500);
  `);
  expect(result.status).toBe(1);
  expect(result.stdout).not.toContain("still running");
  expect(result.stderr).toContain("Uncaught exception");
  expect(result.stderr).toContain("broken state");
});
