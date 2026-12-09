import jwt from "jsonwebtoken";
import { UserInterface } from "../models/user-model";
import UserDB from "../db/postgres/userDB";
import env from "../enviroment/env";
import { Request, Response, NextFunction } from "express";
import { AccessTokenPayload, isSessionActive } from "./utils/session";

const userDB = new UserDB();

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

    const fullUser = await userDB.getUserInfo(user._id);
    const state = fullUser
      ? await userDB.getSessionState(fullUser._id, decoded.sid)
      : null;

    if (!fullUser || !isSessionActive(state, decoded)) {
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
