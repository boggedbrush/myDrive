import { NextFunction, Request, Response } from "express";
import { rateLimit, Options } from "express-rate-limit";
import env from "../enviroment/env";

/**
 * Per-client-IP rate limits for the unauthenticated and credential
 * endpoints. Counters live in memory (one server process). Behind a reverse
 * proxy, set TRUST_PROXY so the client address comes from X-Forwarded-For;
 * otherwise every request appears to come from the proxy.
 *
 * Each limit is configurable (RATE_LIMIT_* = number of requests per
 * window); RATE_LIMIT_ENABLED=false turns them all off.
 */

const MINUTE = 60 * 1000;

const limitFrom = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const passThrough = (_req: Request, _res: Response, next: NextFunction) =>
  next();

const createLimiter = (
  windowMs: number,
  limit: number,
  options: Partial<Options> = {}
) => {
  if (!env.rateLimitEnabled) return passThrough;
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-6",
    legacyHeaders: false,
    handler: (_req, res, _next, opts) => {
      const retryMinutes = Math.max(1, Math.ceil(opts.windowMs / MINUTE));
      res
        .status(429)
        .send(
          `Too many requests. Please wait up to ${retryMinutes} minute${
            retryMinutes === 1 ? "" : "s"
          } and try again.`
        );
    },
    ...options,
  });
};

/** Failed logins only (a successful login does not count). */
export const loginLimiter = createLimiter(
  15 * MINUTE,
  limitFrom(env.rateLimitLogin, 10),
  { skipSuccessfulRequests: true }
);

/** Account creation. */
export const createAccountLimiter = createLimiter(
  60 * MINUTE,
  limitFrom(env.rateLimitAccount, 10)
);

/** Password reset and email verification (sending and using links). */
export const emailLimiter = createLimiter(
  60 * MINUTE,
  limitFrom(env.rateLimitEmail, 20)
);

/** Access-token refresh (every open tab refreshes about every 20 minutes). */
export const refreshLimiter = createLimiter(
  15 * MINUTE,
  limitFrom(env.rateLimitRefresh, 300)
);

/** Public and one-time link info and downloads. */
export const publicLinkLimiter = createLimiter(
  15 * MINUTE,
  limitFrom(env.rateLimitPublic, 300)
);
