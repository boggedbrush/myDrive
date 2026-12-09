import crypto from "crypto";
import bcrypt from "bcryptjs";
import { query } from "./pool";
import { newId, parseId } from "../ids";
import User, { normalizeEmail, UserRow } from "../../models/user-model";
import NotAuthorizedError from "../../utils/NotAuthorizedError";

const USER_COLUMNS = `id, email, password, private_key, public_key,
  email_verified, email_token, password_reset_token, password_last_modified,
  tokens_valid_after, created_at, updated_at`;

// Compared against when the email is unknown, so that an unknown email
// takes as long as a wrong password and gets the same answer.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(
  crypto.randomBytes(16).toString("hex"),
  8
);

export type RefreshTokenEntry = {
  token: string;
  uuid: string;
  time: number;
  sid?: string;
  rotatedAt?: number;
};

export type VideoTokenEntry = {
  token: string;
  uuid: string;
  time: number;
  sid?: string;
};

class UserDB {
  getUserInfo = async (userID: unknown, { forUpdate = false } = {}) => {
    const id = parseId(userID);
    if (!id) return null;
    const { rows } = await query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM users WHERE id = $1${
        forUpdate ? " FOR UPDATE" : ""
      }`,
      [id]
    );
    return rows[0] ? new User(rows[0]) : null;
  };

  getUserByEmail = async (email: unknown) => {
    const { rows } = await query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM users WHERE email = $1`,
      [normalizeEmail(email)]
    );
    return rows[0] ? new User(rows[0]) : null;
  };

  /** The user with this email and password, else 401 (same answer for both). */
  findByCreds = async (email: unknown, password: string) => {
    const user = await this.getUserByEmail(email);
    const isMatch = await bcrypt.compare(
      password,
      user ? user.password : DUMMY_PASSWORD_HASH
    );
    if (!user || !isMatch) {
      throw new NotAuthorizedError("Incorrect email or password");
    }
    return user;
  };

  /**
   * Inserts a new user with an already hashed password and wrapped keys.
   * Returns null when the email is taken.
   */
  createUser = async (fields: {
    email: string;
    passwordHash: string;
    privateKey: string;
    publicKey: string;
  }) => {
    const { rows } = await query<UserRow>(
      `INSERT INTO users (id, email, password, private_key, public_key, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, now(), now())
       ON CONFLICT (email) DO NOTHING
       RETURNING ${USER_COLUMNS}`,
      [newId(), fields.email, fields.passwordHash, fields.privateKey, fields.publicKey]
    );
    return rows[0] ? new User(rows[0]) : null;
  };

  /** What the auth middleware needs to tell whether a session is live. */
  getSessionState = async (userID: unknown, sid: string | undefined) => {
    const id = parseId(userID);
    if (!id) return null;
    const { rows } = await query<{
      tokens_valid_after: number | null;
      has_session: boolean;
    }>(
      `SELECT u.tokens_valid_after,
              ($2::text IS NOT NULL AND EXISTS (
                SELECT 1 FROM refresh_tokens t WHERE t.user_id = u.id AND t.sid = $2
              )) AS has_session
         FROM users u WHERE u.id = $1`,
      [id, sid ?? null]
    );
    if (!rows[0]) return null;
    return {
      tokensValidAfter: rows[0].tokens_valid_after ?? undefined,
      hasSession: rows[0].has_session,
    };
  };

  getRefreshToken = async (userID: string, encryptedToken: string) => {
    const { rows } = await query(
      `SELECT token, uuid, time, sid, rotated_at FROM refresh_tokens
        WHERE user_id = $1 AND token = $2 ORDER BY id LIMIT 1`,
      [userID, encryptedToken]
    );
    if (!rows[0]) return null;
    const entry: RefreshTokenEntry = {
      token: rows[0].token,
      uuid: rows[0].uuid,
      time: rows[0].time,
    };
    if (rows[0].sid !== null) entry.sid = rows[0].sid;
    if (rows[0].rotated_at !== null) entry.rotatedAt = rows[0].rotated_at;
    return entry;
  };

  getVideoToken = async (userID: string, encryptedToken: string) => {
    const { rows } = await query(
      `SELECT token, uuid, time, sid FROM video_tokens
        WHERE user_id = $1 AND token = $2 ORDER BY id LIMIT 1`,
      [userID, encryptedToken]
    );
    if (!rows[0]) return null;
    const entry: VideoTokenEntry = {
      token: rows[0].token,
      uuid: rows[0].uuid,
      time: rows[0].time,
    };
    if (rows[0].sid !== null) entry.sid = rows[0].sid;
    return entry;
  };

  hasSession = async (userID: string, sid: string) => {
    const { rows } = await query(
      "SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND sid = $2 LIMIT 1",
      [userID, sid]
    );
    return rows.length > 0;
  };

  removeRefreshToken = async (userID: string, encryptedToken: string) => {
    await query("DELETE FROM refresh_tokens WHERE user_id = $1 AND token = $2", [
      userID,
      encryptedToken,
    ]);
  };

  removeVideoToken = async (userID: string, encryptedToken: string) => {
    await query("DELETE FROM video_tokens WHERE user_id = $1 AND token = $2", [
      userID,
      encryptedToken,
    ]);
  };

  /** Drops this browser's refresh tokens issued before `before` (ms). */
  removeOldRefreshTokens = async (userID: string, uuid: string, before: number) => {
    await query(
      "DELETE FROM refresh_tokens WHERE user_id = $1 AND uuid = $2 AND time < $3",
      [userID, uuid, before]
    );
  };

  removeOldVideoTokens = async (userID: string, uuid: string, before: number) => {
    await query(
      "DELETE FROM video_tokens WHERE user_id = $1 AND uuid = $2 AND time < $3",
      [userID, uuid, before]
    );
  };

  /** Ends one session: its refresh tokens and its video tokens. */
  revokeSession = async (userID: string, sid: string) => {
    await query("DELETE FROM refresh_tokens WHERE user_id = $1 AND sid = $2", [
      userID,
      sid,
    ]);
    await query("DELETE FROM video_tokens WHERE user_id = $1 AND sid = $2", [
      userID,
      sid,
    ]);
  };

  /** Ends every session of the user. */
  revokeAllSessions = async (userID: string) => {
    await query("DELETE FROM refresh_tokens WHERE user_id = $1", [userID]);
    await query("DELETE FROM video_tokens WHERE user_id = $1", [userID]);
  };

  setTokensValidAfter = async (userID: string, time: number) => {
    await query(
      "UPDATE users SET tokens_valid_after = $2, updated_at = now() WHERE id = $1",
      [userID, time]
    );
  };

  setEmailVerified = async (userID: string) => {
    await query(
      `UPDATE users SET email_verified = true, email_token = NULL, updated_at = now()
        WHERE id = $1`,
      [userID]
    );
  };

  /**
   * Stores a new password hash and the data key rewrapped for it, ends
   * every session, and applies the extra changes (all in the caller's
   * transaction).
   */
  replacePassword = async (
    userID: string,
    fields: {
      passwordHash: string;
      privateKey: string;
      publicKey: string;
      tokensValidAfter: number;
      passwordLastModified?: number;
      clearResetToken?: boolean;
    }
  ) => {
    await query(
      `UPDATE users SET password = $2, private_key = $3, public_key = $4,
              tokens_valid_after = $5,
              password_last_modified = COALESCE($6, password_last_modified),
              password_reset_token = CASE WHEN $7 THEN NULL ELSE password_reset_token END,
              updated_at = now()
        WHERE id = $1`,
      [
        userID,
        fields.passwordHash,
        fields.privateKey,
        fields.publicKey,
        fields.tokensValidAfter,
        fields.passwordLastModified ?? null,
        !!fields.clearResetToken,
      ]
    );
    await this.revokeAllSessions(userID);
  };
}

export default UserDB;
