import User, { UserInterface } from "../../models/user-model";
import bcrypt from "bcryptjs";
import NotFoundError from "../../utils/NotFoundError";
import InternalServerError from "../../utils/InternalServerError";
import sendEmailVerification from "../../utils/sendVerificationEmail";
import File from "../../models/file-model";
import env from "../../enviroment/env";
import jwt from "jsonwebtoken";
import sendVerificationEmail from "../../utils/sendVerificationEmail";
import sendPasswordResetEmail from "../../utils/sendPasswordResetEmail";
import ForbiddenError from "../../utils/ForbiddenError";
import ConflictError from "../../utils/ConflictError";
import NotAuthorizedError from "../../utils/NotAuthorizedError";
import { revokeSession } from "../../middleware/utils/session";

type UserDataType = {
  email: string;
  password: string;
};

type jwtType = {
  iv: Buffer;
  _id: string;
};

const uknownUserType = User as unknown;

const UserStaticType = uknownUserType as {
  findByCreds: (email: string, password: string) => Promise<UserInterface>;
};

class UserService {
  constructor() {}

  login = async (userData: UserDataType, uuid: string | undefined) => {
    const email = userData.email;
    const password = userData.password;

    const user = await UserStaticType.findByCreds(email, password);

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
    const user = await User.findById(userID);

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
        const entry = user.tokens.find(
          (token: { token: string }) => token.token === encryptedToken
        );
        if (entry?.sid) sessions.add(entry.sid);
        await User.updateOne(
          { _id: user._id },
          { $pull: { tokens: { token: encryptedToken } } }
        );
      } catch {
        // An expired or foreign refresh cookie: nothing to remove for it.
      }
    }

    for (const sid of sessions) await revokeSession(user._id, sid);
  };

  /** Ends every session of the user, including their access tokens. */
  logoutAll = async (userID: string) => {
    const user = await User.findById(userID);

    if (!user) throw new NotFoundError("Could Not Find User");

    user.tokens = [];
    user.tempTokens = [];
    user.tokensValidAfter = Date.now();

    await user.save();
  };

  create = async (userData: any, uuid: string | undefined) => {
    if (env.createAcctBlocked) {
      throw new ForbiddenError("Account Creation Blocked");
    }

    const userExistsLookedUp = await User.findOne({ email: userData.email });

    if (userExistsLookedUp) {
      throw new ConflictError("Email Already Exists");
    }

    const user = new User({
      email: userData.email,
      password: userData.password,
    });
    await user.save();

    if (!user) throw new NotFoundError("User Not Found");

    await user.generateEncryptionKeys();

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
    const user = await User.findById(userID);

    if (!user) throw new NotAuthorizedError("User information is incorrect");

    const date = new Date();

    const isMatch = await bcrypt.compare(oldPassword, user.password);

    if (!isMatch) throw new NotAuthorizedError("User information is incorrect");

    const encryptionKey = user.getEncryptionKey();

    user.password = newPassword;

    user.tokens = [];
    user.tempTokens = [];
    user.passwordLastModified = date.getTime();
    user.tokensValidAfter = date.getTime();

    await user.save();
    await user.changeEncryptionKey(encryptionKey!);

    const { accessToken, refreshToken } = await user.generateAuthToken(uuid);

    return { accessToken, refreshToken };
  };

  getUserDetailed = async (userID: string) => {
    const user = await User.findById(userID);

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

    const user = await User.findById(decoded._id);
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
    user.emailVerified = true;
    user.emailToken = undefined;
    await user.save();
    return user;
  };

  resendVerifyEmail = async (userID: string) => {
    const user = await User.findById(userID);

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

  sendPasswordReset = async (email: string) => {
    if (env.emailVerification !== "true") {
      throw new ForbiddenError("Email Verification Not Enabled");
    }

    const user = await User.findOne({ email });

    // The same answer whether or not an account uses this address.
    if (!user) return;

    const passwordResetToken = await user.generatePasswordResetToken();

    await sendPasswordResetEmail(user, passwordResetToken!);
  };

  resetPassword = async (newPassword: string, verifyToken: string) => {
    const { user, matches } = await this.userForLinkToken(
      verifyToken,
      "passwordResetToken"
    );

    if (!matches) throw new ForbiddenError("Reset Password Token Do Not Match");

    const encryptionKey = user.getEncryptionKey();

    user.password = newPassword;

    user.tokens = [];
    user.tempTokens = [];
    user.passwordResetToken = undefined;
    user.tokensValidAfter = Date.now();

    await user.save();
    await user.changeEncryptionKey(encryptionKey!);
  };
}

export default UserService;
