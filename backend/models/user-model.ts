import validator from "validator";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import env from "../enviroment/env";
import { newSessionID } from "../utils/sessionID";
import { wrapDataKey } from "../utils/userKeyWrap";
import { query } from "../db/postgres/pool";

/**
 * A user as the services see it, loaded from the users table (see
 * db/postgres/userDB.ts). Sessions (refresh tokens) and video tokens live in
 * their own tables and are not loaded with the user.
 *
 * The token and key routines below are those of myDrive 4.x unchanged:
 * stored tokens, wrapped keys and every encrypted file depend on them.
 */
export type UserRow = {
  id: string;
  email: string;
  password: string;
  private_key: string | null;
  public_key: string | null;
  email_verified: boolean | null;
  email_token: string | null;
  password_reset_token: string | null;
  password_last_modified: number | null;
  tokens_valid_after: number | null;
  created_at: Date;
  updated_at: Date;
};

const maxAgeAccess = 60 * 1000 * 20 + 1000 * 60;
const maxAgeRefresh = 60 * 1000 * 60 * 24 * 30 + 1000 * 60;

// A numeric string with no unit is read as milliseconds by jsonwebtoken (a
// number would be seconds): the tokens' lifetimes are the maxAge* values
// above in ms. The cast only satisfies the typings, which expect a unit.
type ExpiresIn = NonNullable<jwt.SignOptions["expiresIn"]>;

const maxAgeAccessStreamVideo = 60 * 1000 * 60 * 24;

/** Email as stored and looked up (the 4.x schema trimmed and lowercased). */
export const normalizeEmail = (email: unknown) =>
  String(email ?? "")
    .trim()
    .toLowerCase();

/** The 4.x schema's email validator. Throws on an invalid address. */
export const validateEmail = (value: string) => {
  if (!validator.isEmail(value)) {
    throw new Error("Email is invalid");
  } else if (value.length > 320) {
    throw new Error("Email length must be less than 320 characters");
  } else if (value.length < 3) {
    throw new Error("Email length must be at least 3 characters");
  }
};

/**
 * The 4.x schema's password setter and validator: the password is trimmed
 * before it is hashed (login compares the password as typed, as 4.x did).
 * Returns the trimmed password; throws when its length is out of range.
 */
export const preparePassword = (value: unknown) => {
  const password = String(value ?? "").trim();
  if (password.length < 6) {
    throw new Error("Password length must be at least 6 characters");
  } else if (password.length > 256) {
    throw new Error("Password length must be less than 256 characters");
  }
  return password;
};

export class User {
  _id: string;
  email: string;
  password: string;
  privateKey?: string;
  publicKey?: string;
  emailVerified?: boolean;
  emailToken?: string;
  passwordResetToken?: string;
  passwordLastModified?: number;
  tokensValidAfter?: number;
  createdAt: Date;
  updatedAt: Date;

  constructor(row: UserRow) {
    this._id = row.id;
    this.email = row.email;
    this.password = row.password;
    this.privateKey = row.private_key ?? undefined;
    this.publicKey = row.public_key ?? undefined;
    this.emailVerified = row.email_verified ?? undefined;
    this.emailToken = row.email_token ?? undefined;
    this.passwordResetToken = row.password_reset_token ?? undefined;
    this.passwordLastModified = row.password_last_modified ?? undefined;
    this.tokensValidAfter = row.tokens_valid_after ?? undefined;
    this.createdAt = row.created_at;
    this.updatedAt = row.updated_at;
  }

  /** The response shape of 4.x: no password, keys or tokens. */
  toJSON() {
    return {
      _id: this._id,
      email: this.email,
      ...(env.emailVerification === "true"
        ? { emailVerified: this.emailVerified || false }
        : {}),
      ...(this.passwordLastModified !== undefined
        ? { passwordLastModified: this.passwordLastModified }
        : {}),
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      __v: 0,
    };
  }

  /**
   * Issues a video token (24 h) for session `sid`. Without a session (the
   * access token predates sessions), logging out cannot find the video
   * token to revoke it, so it expires with that access token instead: pass
   * the access token's expiry (ms) as `notAfter`.
   */
  generateAuthTokenStreamVideo = async (
    uuid: string | undefined,
    sid?: string,
    notAfter?: number
  ) => {
    const iv = crypto.randomBytes(16);
    const time = Date.now();

    const lifetime = Math.max(
      1000,
      Math.min(
        maxAgeAccessStreamVideo,
        notAfter === undefined ? maxAgeAccessStreamVideo : notAfter - time
      )
    );

    const accessTokenStreamVideo = jwt.sign(
      { _id: this._id, iv, time },
      env.passwordAccess!,
      { expiresIn: lifetime.toString() as ExpiresIn }
    );

    const encryptedToken = this.encryptToken(
      accessTokenStreamVideo,
      this.getEncryptionKey(),
      iv
    );

    await query(
      "INSERT INTO video_tokens (user_id, token, uuid, time, sid) VALUES ($1, $2, $3, $4, $5)",
      [this._id, encryptedToken, uuid ? uuid : "unknown", time, sid ?? null]
    );

    return accessTokenStreamVideo;
  };

  /**
   * Issues an access and a refresh token for session `sid` (a new session
   * when not given) and stores the encrypted refresh token.
   */
  generateAuthToken = async (
    uuid: string | undefined,
    sid: string = newSessionID()
  ) => {
    const iv = crypto.randomBytes(16);
    const time = Date.now();

    const userObj = {
      _id: this._id,
      emailVerified: this.emailVerified,
      email: this.email,
    };

    const accessToken = jwt.sign(
      { user: userObj, iv, sid },
      env.passwordAccess!,
      { expiresIn: maxAgeAccess.toString() as ExpiresIn }
    );
    const refreshToken = jwt.sign(
      { _id: this._id, iv, time, sid },
      env.passwordRefresh!,
      { expiresIn: maxAgeRefresh.toString() as ExpiresIn }
    );

    const encryptedToken = this.encryptToken(
      refreshToken,
      this.getEncryptionKey(),
      iv
    );

    await query(
      "INSERT INTO refresh_tokens (user_id, token, uuid, time, sid) VALUES ($1, $2, $3, $4, $5)",
      [this._id, encryptedToken, uuid ? uuid : "unknown", time, sid]
    );

    return { accessToken, refreshToken, sid };
  };

  encryptToken = (token: string, key: any, iv: any) => {
    iv = Buffer.from(iv, "hex");

    const TOKEN_CIPHER_KEY = crypto.createHash("sha256").update(key).digest();
    const cipher = crypto.createCipheriv("aes-256-cbc", TOKEN_CIPHER_KEY, iv);
    const encryptedText = cipher.update(token);

    return Buffer.concat([encryptedText, cipher.final()]).toString("hex");
  };

  /** A new random data key, wrapped for this user's password hash. */
  newEncryptionKeys = () =>
    wrapDataKey(this.password, crypto.randomBytes(32), env.key!);

  getEncryptionKey = (): Buffer | undefined => {
    try {
      const userPassword = this.password;
      const masterEncryptedText = this.privateKey!;
      const masterPassword = env.key!;
      const iv = Buffer.from(this.publicKey!, "hex");

      const USER_CIPHER_KEY = crypto
        .createHash("sha256")
        .update(userPassword)
        .digest();
      const MASTER_CIPHER_KEY = crypto
        .createHash("sha256")
        .update(masterPassword)
        .digest();

      const unhexMasterText = Buffer.from(masterEncryptedText, "hex");
      const masterDecipher = crypto.createDecipheriv(
        "aes-256-cbc",
        MASTER_CIPHER_KEY,
        iv
      );
      let masterDecrypted = masterDecipher.update(unhexMasterText);
      masterDecrypted = Buffer.concat([masterDecrypted, masterDecipher.final()]);

      const decipher = crypto.createDecipheriv("aes-256-cbc", USER_CIPHER_KEY, iv);
      let decrypted = decipher.update(masterDecrypted);
      decrypted = Buffer.concat([decrypted, decipher.final()]);

      return decrypted;
    } catch (e) {
      console.log("Get Encryption Key Error", e);
      return undefined;
    }
  };

  /** A 1-day email verification token, stored encrypted on the user. */
  generateEmailVerifyToken = async () => {
    const iv = crypto.randomBytes(16);
    const token = jwt.sign({ _id: this._id, iv }, env.passwordAccess!, {
      expiresIn: "1d",
    });
    const encryptedToken = this.encryptToken(token, this.getEncryptionKey(), iv);
    this.emailToken = encryptedToken;
    await query(
      "UPDATE users SET email_token = $2, updated_at = now() WHERE id = $1",
      [this._id, encryptedToken]
    );
    return token;
  };

  /** A 1-hour password reset token, stored encrypted on the user. */
  generatePasswordResetToken = async () => {
    const iv = crypto.randomBytes(16);
    const token = jwt.sign({ _id: this._id, iv }, env.passwordAccess!, {
      expiresIn: "1h",
    });
    const encryptedToken = this.encryptToken(token, this.getEncryptionKey(), iv);
    this.passwordResetToken = encryptedToken;
    await query(
      "UPDATE users SET password_reset_token = $2, updated_at = now() WHERE id = $1",
      [this._id, encryptedToken]
    );
    return token;
  };
}

export type UserInterface = User;

export default User;
