import crypto from "crypto";

/**
 * Ids are 24-character lowercase hex strings, the form of the MongoDB
 * ObjectIds myDrive 4.x used: 4 bytes of seconds since the epoch, 5 random
 * bytes fixed per process, 3 bytes of a counter. Ids made by one process
 * increase, and ids made later sort later, which keeps index inserts local.
 */
const PROCESS_UNIQUE = crypto.randomBytes(5);
let counter = crypto.randomInt(0x1000000);

export const newId = () => {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32BE(Math.floor(Date.now() / 1000) >>> 0, 0);
  PROCESS_UNIQUE.copy(bytes, 4);
  counter = (counter + 1) % 0x1000000;
  bytes.writeUIntBE(counter, 9, 3);
  return bytes.toString("hex");
};

const ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export const isValidId = (value: unknown): value is string =>
  typeof value === "string" && ID_PATTERN.test(value);

/** A malformed id in a request: answered with 400 "Invalid ID". */
export class InvalidIdError extends Error {
  code = 400;
  constructor() {
    super("Invalid ID");
    this.name = "InvalidIdError";
  }
}

/**
 * Reads an id from a request the way 4.x did (new ObjectId(value)):
 * 24 hex digits in either case are accepted and lowercased; null and
 * undefined name nothing (ObjectId made a fresh id that matched no row, so
 * the request ended in a 404); anything else is an InvalidIdError (400).
 *
 * ObjectId once also took any 12-character string as raw bytes; the bson
 * library used by 4.x (v6+) no longer does, and neither does this.
 */
export const parseId = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (isValidId(value)) return value.toLowerCase();
  throw new InvalidIdError();
};

/** The valid ids among values, lowercased (others are skipped silently). */
export const validIds = (values: unknown[]) =>
  values.filter(isValidId).map((id) => id.toLowerCase());

/**
 * A request value that is used as a string (a parent id, a name, a search
 * term). Mongoose answered other shapes (objects, arrays from a crafted
 * query string) with a cast error, 400 "Invalid request data".
 */
export class InvalidRequestDataError extends Error {
  code = 400;
  constructor() {
    super("Invalid request data");
    this.name = "InvalidRequestDataError";
  }
}

export const requestString = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  throw new InvalidRequestDataError();
};
