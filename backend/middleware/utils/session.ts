import { lockKey, query, takeLock } from "../../db/postgres/pool";
import UserDB from "../../db/postgres/userDB";

const userDB = new UserDB();

/**
 * Sessions.
 *
 * Each login (or account creation, email verification, password change)
 * starts a session with a random id, `sid`. The sid is in the access token,
 * in the refresh token's stored entry (refresh_tokens.sid) and in the video
 * tokens issued from it (video_tokens.sid). An access token is only
 * accepted while an entry with its sid exists, so logging out (one session)
 * or logging out everywhere, a password change or a reset (all sessions)
 * take effect at once instead of when the 20-minute access token expires.
 *
 * Tokens issued by myDrive 4.0.x carry no sid. Their refresh entries keep
 * working and get a sid on their next refresh. Their access tokens are
 * accepted until user.tokensValidAfter, which logout-all, password change
 * and reset set.
 *
 * Refresh tokens are single-use, and a session is one chain of them:
 * refreshing marks the presented entry rotatedAt and supersedes (marks
 * rotatedAt) every other unused entry of the session, so the new entry is
 * the session's only unused one. The frontend may refresh from several
 * requests at once, so a rotated or superseded token is still accepted for
 * ROTATION_GRACE_MS (and supersedes in turn). Presenting it after that is
 * treated as theft and ends the whole session, and so is presenting a
 * token of the session whose entry has been pruned (see authRefresh).
 */

export const ROTATION_GRACE_MS = 60 * 1000;

export type AccessTokenPayload = {
  iv: Buffer;
  sid?: string;
  iat?: number;
  exp?: number;
  user: {
    _id: string;
    email: string;
    emailVerified?: boolean;
  };
};

export type SessionState = {
  hasSession: boolean;
  tokensValidAfter?: number;
} | null;

export const isSessionActive = (
  state: SessionState,
  payload: AccessTokenPayload
) => {
  if (!state) return false;
  if (payload.sid) return state.hasSession;
  // Issued before sessions had ids.
  if (!state.tokensValidAfter) return true;
  return (payload.iat || 0) * 1000 >= state.tokensValidAfter;
};

/**
 * Lock order for a user's sessions. Transactions that change a user's
 * refresh entries take, in this order: the user's "refresh" advisory lock,
 * then the user's row, then refresh_tokens rows. A refresh locks the row
 * with FOR KEY SHARE (what inserting its new entry takes anyway); logout
 * everywhere, password change and password reset lock it FOR UPDATE. Taken
 * in any other order, a refresh and one of those could each wait for a lock
 * the other holds (a deadlock, answered with a 500).
 */
export const lockUserSessions = (userID: string) =>
  takeLock(lockKey("refresh", String(userID)));

/** The locks a refresh takes before it reads or writes refresh entries. */
export const lockForRefresh = async (userID: string) => {
  await lockUserSessions(userID);
  await query("SELECT 1 FROM users WHERE id = $1 FOR KEY SHARE", [userID]);
};

/** Ends one session: its refresh entries and its video tokens. */
export const revokeSession = (userID: string, sid: string) =>
  userDB.revokeSession(String(userID), sid);

/**
 * Marks the presented refresh entry as used (and gives a pre-session entry
 * its sid), supersedes the other unused entries of the session, and drops
 * entries of the session that were rotated before the grace period, so the
 * list stays short. Returns false if the presented entry no longer exists
 * (the session ended meanwhile); then no new token may be issued.
 *
 * Runs in the caller's transaction, which holds the locks of
 * lockForRefresh.
 */
export const rotateRefreshEntry = async (
  userID: string,
  encryptedToken: string,
  sid: string
) => {
  const now = Date.now();
  const presented = await query(
    "SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND token = $2 LIMIT 1",
    [userID, encryptedToken]
  );
  if (!presented.rows.length) return false;
  await query(
    `UPDATE refresh_tokens SET rotated_at = $4, sid = $3
      WHERE user_id = $1 AND rotated_at IS NULL AND (token = $2 OR sid = $3)`,
    [userID, encryptedToken, sid, now]
  );
  await query(
    "DELETE FROM refresh_tokens WHERE user_id = $1 AND sid = $2 AND rotated_at < $3",
    [userID, sid, now - ROTATION_GRACE_MS]
  );
  return true;
};
