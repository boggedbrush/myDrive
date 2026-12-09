import { NextFunction, Request, Response } from "express";

/**
 * Refuses (400) a request whose JSON body or query string holds an object
 * key that starts with "$", at any depth. No route of the API takes such
 * keys, so they only ever come from a crafted request. myDrive 4.x stored
 * its data in MongoDB, which reads such keys as query operators
 * ({"email": {"$ne": null}} matches any user); with PostgreSQL every value
 * reaches the database as a bound parameter and cannot act as an operator,
 * but the answer to such requests stays what clients have seen so far.
 *
 * Request values are otherwise checked where they are used: express-
 * validator rules in middleware/, and parseId() / requestString() in
 * db/ids.ts for ids and strings that reach a query.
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
