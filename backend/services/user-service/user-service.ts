import crypto from "crypto";
import User, {
  normalizeEmail,
  preparePassword,
  validateEmail,
} from "../../models/user-model";
import bcrypt from "bcryptjs";
import NotFoundError from "../../utils/NotFoundError";
import InternalServerError from "../../utils/InternalServerError";
import sendEmailVerification from "../../utils/sendVerificationEmail";
import env from "../../enviroment/env";
import jwt from "jsonwebtoken";
import sendVerificationEmail from "../../utils/sendVerificationEmail";
import sendPasswordResetEmail from "../../utils/sendPasswordResetEmail";
import ForbiddenError from "../../utils/ForbiddenError";
import ConflictError from "../../utils/ConflictError";
import NotAuthorizedError from "../../utils/NotAuthorizedError";
import {
  lockUserSessions,
  revokeSession,
} from "../../middleware/utils/session";
import { wrapDataKey } from "../../utils/userKeyWrap";
import UserDB from "../../db/postgres/userDB";
import { transaction } from "../../db/postgres/pool";

const userDB = new UserDB();

type UserDataType = {
  email: string;
  password: string;
};

type jwtType = {
  iv: Buffer;
  _id: string;
};

class UserService {
  constructor() {}

  login = async (userData: UserDataType, uuid: string | undefined) => {
    const email = userData.email;
    const password = userData.password;

    const user = await userDB.findByCreds(email, password);

    if (!user) throw new NotFoundError("Cannot Find User");

    const { accessToken, refreshToken } = await user.generateAuthToken(uuid);

    if (!accessToken || !refreshToken)
      throw new NotFoundError("Login User Not Found Error");

    return { user, accessToken, refreshToken };
  };

  /**
   * Ends the current session: the presented refresh token, every token of
   * its session (sid from the access token or the refresh entry), and the
   * video tokens issued in it.
   */
  logout = async (
    userID: string,
    refreshToken: string | undefined,
    accessSession: string | undefined
  ) => {
    const user = await userDB.getUserInfo(userID);

    if (!user) throw new NotFoundError("Could Not Find User");

    const sessions = new Set<string>();
    if (accessSession) sessions.add(accessSession);

    if (refreshToken) {
      try {
        const decoded = jwt.verify(
          refreshToken,
          env.passwordRefresh!
        ) as jwtType;
        const encrpytionKey = user.getEncryptionKey();
        const encryptedToken = user.encryptToken(
          refreshToken,
          encrpytionKey,
          decoded.iv
        );
        const entry = await userDB.getRefreshToken(user._id, encryptedToken);
        if (entry?.sid) sessions.add(entry.sid);
        await userDB.removeRefreshToken(user._id, encryptedToken);
      } catch {
        // An expired or foreign refresh cookie: nothing to remove for it.
      }
    }

    for (const sid of sessions) await revokeSession(user._id, sid);
  };

  /** Ends every session of the user, including their access tokens. */
  logoutAll = async (userID: string) => {
    await transaction(async () => {
      // Lock order: see lockUserSessions.
      await lockUserSessions(userID);
      const user = await userDB.getUserInfo(userID, { forUpdate: true });

      if (!user) throw new NotFoundError("Could Not Find User");

      await userDB.revokeAllSessions(user._id);
      await userDB.setTokensValidAfter(user._id, Date.now());
    });
  };

  create = async (userData: any, uuid: string | undefined) => {
    if (env.createAcctBlocked) {
      throw new ForbiddenError("Account Creation Blocked");
    }

    const email = normalizeEmail(userData.email);

    if (await userDB.getUserByEmail(email)) {
      throw new ConflictError("Email Already Exists");
    }

    validateEmail(email);
    const passwordHash = await bcrypt.hash(preparePassword(userData.password), 8);
    const dataKey = crypto.randomBytes(32);
    const { privateKey, publicKey } = wrapDataKey(passwordHash, dataKey, env.key!);

    const user = await userDB.createUser({
      email,
      passwordHash,
      privateKey,
      publicKey,
    });

    // Created by a concurrent request for the same address.
    if (!user) throw new ConflictError("Email Already Exists");

    const { accessToken, refreshToken } = await user.generateAuthToken(uuid);

    let emailSent = false;

    if (env.emailVerification === "true") {
      const emailToken = await user.generateEmailVerifyToken();

      emailSent = await sendEmailVerification(user, emailToken);
    }

    if (!accessToken || !refreshToken)
      throw new InternalServerError("Could Not Create New User Error");

    return { user, accessToken, refreshToken, emailSent };
  };

  changePassword = async (
    userID: string,
    oldPassword: string,
    newPassword: string,
    oldRefreshToken: string,
    uuid: string | undefined
  ) => {
    const user = await userDB.getUserInfo(userID);

    if (!user) throw new NotAuthorizedError("User information is incorrect");

    const isMatch = await bcrypt.compare(oldPassword, user.password);

    if (!isMatch) throw new NotAuthorizedError("User information is incorrect");

    const now = Date.now();
    return transaction(async () => {
      await this.replacePassword(user, newPassword, {
        tokensValidAfter: now,
        passwordLastModified: now,
      });

      const updated = await userDB.getUserInfo(userID);
      if (!updated) throw new NotAuthorizedError("User information is incorrect");

      const { accessToken, refreshToken } = await updated.generateAuthToken(uuid);

      return { accessToken, refreshToken };
    });
  };

  /**
   * Sets a new password and rewraps the user's data key for it, in the
   * caller's transaction, so a failure or a concurrent change cannot leave
   * a password whose hash does not unwrap the stored key. The user's row is
   * locked first; if its password hash, wrapped key or (for a reset) reset
   * token are no longer the ones that were checked, another change came
   * first: 409. The new password is trimmed, validated and hashed exactly as
   * account creation does, and the data key itself is unchanged. Every
   * session is ended.
   */
  private replacePassword = async (
    user: User,
    newPassword: string,
    changes: {
      tokensValidAfter: number;
      passwordLastModified?: number;
      clearResetToken?: boolean;
    }
  ) => {
    // Lock order: see lockUserSessions.
    await lockUserSessions(user._id);
    const current = await userDB.getUserInfo(user._id, { forUpdate: true });
    if (
      !current ||
      current.password !== user.password ||
      current.privateKey !== user.privateKey ||
      (changes.clearResetToken &&
        current.passwordResetToken !== user.passwordResetToken)
    ) {
      throw new ConflictError("The account was changed at the same time");
    }

    const dataKey = current.getEncryptionKey();
    if (!dataKey) throw new InternalServerError("Could not read the user key");

    const newHash = await bcrypt.hash(preparePassword(newPassword), 8);

    const { privateKey, publicKey } = wrapDataKey(newHash, dataKey, env.key!);

    await userDB.replacePassword(user._id, {
      passwordHash: newHash,
      privateKey,
      publicKey,
      ...changes,
    });
  };

  getUserDetailed = async (userID: string) => {
    const user = await userDB.getUserInfo(userID);

    if (!user) throw new NotFoundError("Cannot find user");

    return user;
  };

  /**
   * Decodes an emailed link token (verify-email or reset-password) and
   * loads its user. Any invalid, expired or unknown link is a 403.
   */
  private userForLinkToken = async (
    linkToken: string,
    field: "emailToken" | "passwordResetToken"
  ) => {
    let decoded: jwtType;
    try {
      decoded = jwt.verify(linkToken, env.passwordAccess!) as jwtType;
    } catch {
      throw new ForbiddenError("Invalid or expired link");
    }

    let user: User | null;
    try {
      user = await userDB.getUserInfo(decoded._id);
    } catch {
      user = null;
    }
    if (!user || !user[field]) throw new ForbiddenError("Invalid or expired link");

    const encryptedToken = user.encryptToken(
      linkToken,
      user.getEncryptionKey(),
      decoded.iv
    );

    return { user, matches: encryptedToken === user[field] };
  };

  verifyEmail = async (verifyToken: string) => {
    const { user, matches } = await this.userForLinkToken(
      verifyToken,
      "emailToken"
    );

    if (!matches) throw new ForbiddenError("Email Token Verification Failed");

    // Single use.
    await userDB.setEmailVerified(user._id);
    user.emailVerified = true;
    user.emailToken = undefined;
    return user;
  };

  resendVerifyEmail = async (userID: string) => {
    const user = await userDB.getUserInfo(userID);

    if (!user) throw new NotFoundError("Cannot find user");

    const verifiedEmail = user.emailVerified;

    if (env.emailVerification !== "true") {
      throw new ForbiddenError("Email Verification Disabled");
    }

    if (!verifiedEmail) {
      const emailToken = await user.generateEmailVerifyToken();
      const result = await sendVerificationEmail(user, emailToken);
      if (!result) throw new InternalServerError("Email Verification Error");
    } else {
      throw new ForbiddenError("Email Already Authorized");
    }
  };

  /**
   * Answers at once, the same way whether or not an account uses the
   * address: looking the account up, saving the reset token and sending
   * the mail happen after the answer (errors are logged), so the time the
   * answer takes does not tell either.
   */
  sendPasswordReset = async (email: string) => {
    if (env.emailVerification !== "true") {
      throw new ForbiddenError("Email Verification Not Enabled");
    }

    this.mailPasswordReset(String(email)).catch((e) =>
      console.log("Could not send a password reset mail", e)
    );
  };

  private mailPasswordReset = async (email: string) => {
    const user = await userDB.getUserByEmail(email);

    if (!user) return;

    const passwordResetToken = await user.generatePasswordResetToken();

    const sent = await sendPasswordResetEmail(user, passwordResetToken!);
    if (!sent) console.log("Could not send a password reset mail");
  };

  resetPassword = async (newPassword: string, verifyToken: string) => {
    const { user, matches } = await this.userForLinkToken(
      verifyToken,
      "passwordResetToken"
    );

    if (!matches) throw new ForbiddenError("Reset Password Token Do Not Match");

    // The reset link is used up by the same write.
    await transaction(() =>
      this.replacePassword(user, newPassword, {
        tokensValidAfter: Date.now(),
        clearResetToken: true,
      })
    );
  };
}

export default UserService;
