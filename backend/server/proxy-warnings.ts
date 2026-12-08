import { NextFunction, Request, Response } from "express";

/**
 * Warnings about TRUST_PROXY, the setting that tells Express whose
 * X-Forwarded-For header to believe. The rate limits count requests per
 * client address, so:
 * - behind a reverse proxy with TRUST_PROXY unset, every client has the
 *   proxy's address and shares one budget (ten failed logins from anyone
 *   lock everyone out of logging in for 15 minutes);
 * - with TRUST_PROXY=true, every client can pick its own address by sending
 *   X-Forwarded-For, and so escape the limits.
 */

/** The startup warning for a TRUST_PROXY value, or null. */
export const trustProxyStartupWarning = (value: string | undefined) => {
  if (value !== "true") return null;
  return (
    "TRUST_PROXY=true trusts X-Forwarded-For from anyone, so clients can " +
    "choose the address the rate limits count them by. Set it to the " +
    "number of proxies in front of myDrive (usually 1) or to their " +
    "addresses instead."
  );
};

/**
 * Logs once per process, at the first request that carries
 * X-Forwarded-For while no proxy is trusted.
 */
export const createUntrustedProxyWarning = (trustProxy: unknown) => {
  let warned = false;
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!warned && trustProxy === false && req.headers["x-forwarded-for"]) {
      warned = true;
      console.warn(
        "A request arrived with an X-Forwarded-For header, but TRUST_PROXY " +
          "is not set, so it is ignored. If myDrive runs behind a reverse " +
          "proxy, all clients now share one rate limit budget (for example, " +
          "ten failed logins by anyone block every login for 15 minutes). " +
          "Set TRUST_PROXY to the number of proxies in front of myDrive " +
          "(usually TRUST_PROXY=1). If clients connect directly, ignore this."
      );
    }
    next();
  };
};
