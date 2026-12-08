import mongoose from "mongoose";
import User from "../../models/user-model";

/**
 * Sessions.
 *
 * Each login (or account creation, email verification, password change)
 * starts a session with a random id, `sid`. The sid is in the access token,
 * in the refresh token's stored entry (user.tokens[].sid) and in the video
 * tokens issued from it (user.tempTokens[].sid). An access token is only
 * accepted while an entry with its sid exists, so logging out (one session)
 * or logging out everywhere, a password change or a reset (all sessions)
 * take effect at once instead of when the 20-minute access token expires.
 *
 * Tokens issued by myDrive 4.0.x carry no sid. Their refresh entries keep
 * working and get a sid on their next refresh. Their access tokens are
 * accepted until user.tokensValidAfter, which logout-all, password change
 * and reset set.
 *
 * Refresh tokens are single-use: refreshing marks the presented entry
 * rotatedAt. The frontend may refresh from several requests at once, so a
 * rotated token is still accepted for ROTATION_GRACE_MS; presenting it
 * after that is treated as theft and ends the whole session.
 */

export const ROTATION_GRACE_MS = 60 * 1000;

export type AccessTokenPayload = {
  iv: Buffer;
  sid?: string;
  iat?: number;
  user: {
    _id: string;
    email: string;
    emailVerified?: boolean;
  };
};

type SessionState = {
  tokens?: { sid?: string }[];
  tokensValidAfter?: number;
} | null;

/** Projection for loading only what isSessionActive needs. */
export const sessionProjection = (sid: string | undefined) =>
  sid
    ? { tokensValidAfter: 1, tokens: { $elemMatch: { sid } } }
    : { tokensValidAfter: 1 };

export const isSessionActive = (
  state: SessionState,
  payload: AccessTokenPayload
) => {
  if (!state) return false;
  if (payload.sid) {
    return !!state.tokens?.some((token) => token.sid === payload.sid);
  }
  // Issued before sessions had ids.
  if (!state.tokensValidAfter) return true;
  return (payload.iat || 0) * 1000 >= state.tokensValidAfter;
};

/** Ends one session: its refresh entries and its video tokens. */
export const revokeSession = async (
  userID: mongoose.Types.ObjectId | string,
  sid: string
) => {
  await User.updateOne(
    { _id: userID },
    { $pull: { tokens: { sid }, tempTokens: { sid } } }
  );
};

/**
 * Marks a refresh entry as used (and gives a pre-session entry its sid),
 * and drops entries of the session that were rotated before the grace
 * period, so the list stays short.
 */
export const rotateRefreshEntry = async (
  userID: mongoose.Types.ObjectId | string,
  encryptedToken: string,
  sid: string
) => {
  const now = Date.now();
  await User.updateOne(
    {
      _id: userID,
      tokens: {
        $elemMatch: { token: encryptedToken, rotatedAt: { $exists: false } },
      },
    },
    { $set: { "tokens.$.rotatedAt": now, "tokens.$.sid": sid } }
  );
  await User.updateOne(
    { _id: userID },
    {
      $pull: {
        tokens: { sid, rotatedAt: { $lt: now - ROTATION_GRACE_MS } },
      },
    }
  );
};
