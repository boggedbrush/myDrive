import { NextFunction, Request, Response } from "express";

/**
 * Refuses (400) a request whose JSON body or query string holds an object
 * key that starts with "$", at any depth: MongoDB reads such keys as query
 * operators ({"email": {"$ne": null}} matches any user). No route of the
 * API takes such keys, so they only ever come from a crafted request.
 *
 * This is a second line of defence: every route also validates that the
 * fields it passes to a query are strings (express-validator rules in
 * middleware/), or converts them with String() / new ObjectId().
 */
const hasOperatorKey = (value: unknown) => {
  const pending: unknown[] = [value];
  while (pending.length) {
    const current = pending.pop();
    if (current === null || typeof current !== "object") continue;
    if (Array.isArray(current)) {
      pending.push(...current);
      continue;
    }
    for (const [key, child] of Object.entries(current)) {
      if (key.startsWith("$")) return true;
      pending.push(child);
    }
  }
  return false;
};

export const rejectOperatorKeys = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (hasOperatorKey(req.body) || hasOperatorKey(req.query)) {
    res.status(400).send("Invalid request data");
    return;
  }
  next();
};

export default rejectOperatorKeys;
