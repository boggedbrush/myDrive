import { NextFunction, Request, Response } from "express";

/**
 * Refuses (400) a request with a NUL character (U+0000) in a string of its
 * JSON body or query string (keys included) or in its path. PostgreSQL text
 * cannot hold that character, so such a value (a folder name, a search, a
 * list cursor, a link token) would otherwise fail in the database with a
 * 500. Names in multipart uploads are checked where they are read
 * (services/chunk-service).
 *
 * The answer has the shape of the express-validator errors the routes
 * return for other invalid fields.
 */
const NUL = "\u0000";

/** The path (a.b[0]) of the first string holding a NUL, or null. */
const findNul = (value: unknown, path = ""): string | null => {
  if (typeof value === "string") return value.includes(NUL) ? path : null;
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const found = findNul(value[i], `${path}[${i}]`);
      if (found !== null) return found;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (key.includes(NUL)) return childPath;
    const found = findNul(child, childPath);
    if (found !== null) return found;
  }
  return null;
};

const refuse = (res: Response, location: string, path: string) =>
  res.status(400).json({
    errors: [
      {
        type: "field",
        msg: "Must not contain NUL characters",
        path: path.split(NUL).join("\\u0000"),
        location,
      },
    ],
  });

export const rejectNulCharacters = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  // Route parameters are decoded from the path later; %00 is the only way
  // to put a NUL into one.
  if (/%00/i.test(req.path)) {
    refuse(res, "params", req.path.split("?")[0]);
    return;
  }
  const inQuery = findNul(req.query);
  if (inQuery !== null) {
    refuse(res, "query", inQuery);
    return;
  }
  const inBody = findNul(req.body);
  if (inBody !== null) {
    refuse(res, "body", inBody);
    return;
  }
  next();
};

export default rejectNulCharacters;
