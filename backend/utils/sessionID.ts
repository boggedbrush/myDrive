import crypto from "crypto";

/** A new random session id (see middleware/utils/session.ts). */
export const newSessionID = () => crypto.randomBytes(16).toString("hex");
