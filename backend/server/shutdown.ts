/**
 * Graceful shutdown, installed by server-start.ts.
 *
 * On SIGTERM (docker stop, systemd, Kubernetes) or SIGINT (Ctrl+C) the
 * server stops accepting connections, lets the requests in progress finish
 * for up to SHUTDOWN_TIMEOUT_SECONDS (default 8, below the 10 s Docker
 * waits before it kills the process), closes the database pool and exits
 * with code 0. Requests still running after that time are cut off and the
 * exit code is 1. A second signal exits at once.
 */
import type { Server } from "http";
import { secondsSetting } from "../db/postgres/pool";

type Closable = Pick<
  Server,
  "close" | "listening" | "closeIdleConnections" | "closeAllConnections"
>;

export const shutdownTimeoutMs = () =>
  secondsSetting("SHUTDOWN_TIMEOUT_SECONDS", 8);

export const createShutdown = ({
  servers,
  closePool,
  timeoutMs,
  exit = (code: number) => process.exit(code),
  log = console.log,
}: {
  servers: (Closable | undefined | null)[];
  closePool: () => Promise<void>;
  timeoutMs: number;
  exit?: (code: number) => void;
  log?: (message: string) => void;
}) => {
  let shuttingDown = false;

  return async (signal: string) => {
    if (shuttingDown) {
      log(`${signal} received again: exiting now`);
      exit(1);
      return;
    }
    shuttingDown = true;
    log(
      `${signal} received: no new connections; waiting up to ${
        timeoutMs / 1000
      } s for requests in progress`
    );

    const open = servers.filter(
      (server): server is Closable => !!server && server.listening
    );
    const closed = Promise.all(
      open.map(
        (server) => new Promise<void>((resolve) => server.close(() => resolve()))
      )
    );
    // Keep-alive connections are closed as soon as they are idle (between
    // requests), so they do not hold the shutdown up.
    const closeIdle = () => open.forEach((server) => server.closeIdleConnections());
    closeIdle();
    const idleTimer = setInterval(closeIdle, 100);

    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([
      closed.then(() => "done" as const),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
      }),
    ]);
    clearInterval(idleTimer);
    clearTimeout(timer);

    if (outcome === "timeout") {
      log("Requests still in progress after the shutdown timeout were cut off");
      open.forEach((server) => server.closeAllConnections());
    }

    try {
      await closePool();
    } catch (error) {
      log(
        `Closing the database connections failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    log("Server stopped");
    exit(outcome === "timeout" ? 1 : 0);
  };
};

export const installShutdownHandlers = (
  options: Parameters<typeof createShutdown>[0]
) => {
  const shutdown = createShutdown(options);
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
};

export default installShutdownHandlers;
