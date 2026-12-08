import jwt from "jsonwebtoken";
import User, { UserInterface } from "../models/user-model";
import env from "../enviroment/env";
import { Request, Response, NextFunction } from "express";
import { AccessTokenPayload, isSessionActive } from "./utils/session";

interface RequestType extends Request {
  user?: UserInterface;
  token?: string;
  encryptedToken?: string;
  authSession?: string;
  /** When the access token expires (ms). */
  authExpiresAt?: number;
}

const authFullUser = async (
  req: RequestType,
  res: Response,
  next: NextFunction
) => {
  try {
    const accessToken = req.cookies["access-token"];

    if (!accessToken) throw new Error("No Access Token");

    const decoded = jwt.verify(
      accessToken,
      env.passwordAccess!
    ) as AccessTokenPayload;

    const user = decoded.user;

    if (!user) throw new Error("No User");

    const fullUser = await User.findById(user._id);

    if (!fullUser || !isSessionActive(fullUser, decoded)) {
      throw new Error("No User");
    }

    req.user = fullUser;
    req.authSession = decoded.sid;
    req.authExpiresAt = decoded.exp ? decoded.exp * 1000 : undefined;

    next();
  } catch (e) {
    if (
      e instanceof Error &&
      e.message !== "No Access Token" &&
      e.message !== "No User" &&
      e.message !== "Email Not Verified"
    )
      console.log("\nAuthorization Full User Middleware Error:", e.message);

    res.status(401).send("Error Authenticating");
  }
};

export default authFullUser;
