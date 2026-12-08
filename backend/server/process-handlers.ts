/**
 * Process-level error handlers, installed by server-start.ts.
 *
 * unhandledRejection: a promise somewhere rejected without a handler (a bug,
 * e.g. a background task that forgot to catch). Since Node 15 that ends the
 * process, which for this server means every user's uploads and downloads
 * are cut off and, without a restart policy, the service stays down. The
 * rejected promise has no further effect on state, so it is logged and the
 * server keeps running.
 *
 * uncaughtException: a synchronous throw reached the event loop, possibly
 * in the middle of changing state (a half-written response, a stream in an
 * unknown state). Node's documentation says the process must not resume
 * after that, so it is logged and the process exits with code 1, as it
 * would by default; the process manager (docker compose `restart:`) starts
 * it again.
 */
export const installProcessHandlers = () => {
  process.on("unhandledRejection", (reason) => {
    console.error(
      "Unhandled promise rejection (logged; the server keeps running):",
      reason
    );
  });

  process.on("uncaughtException", (error, origin) => {
    console.error(`Uncaught exception (${origin}); exiting:`, error);
    process.exit(1);
  });
};

export default installProcessHandlers;
