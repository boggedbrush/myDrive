import jwt from "jsonwebtoken";
import env from "../enviroment/env";
import { Request, Response, NextFunction } from "express";
import User from "../models/user-model";
import {
  AccessTokenPayload,
  isSessionActive,
  sessionProjection,
} from "./utils/session";

interface RequestType extends Request {
  user?: userAccessType;
  token?: string;
  encryptedToken?: string;
  authSession?: string;
}

type userAccessType = {
  _id: string;
  emailVerified: boolean;
  email: string;
  admin: boolean;
  botChecked: boolean;
  username: string;
};

const auth = async (req: RequestType, res: Response, next: NextFunction) => {
  try {
    const accessToken = req.cookies["access-token"];

    if (!accessToken) throw new Error("No Access Token");

    const decoded = jwt.verify(
      accessToken,
      env.passwordAccess!
    ) as AccessTokenPayload;

    const user = decoded.user as userAccessType;

    if (!user) throw new Error("No User");

    // One indexed read per request: has the session been logged out?
    const state = await User.findById(user._id, sessionProjection(decoded.sid))
      .lean()
      .exec();

    if (!isSessionActive(state, decoded)) throw new Error("No User");

    req.user = user;
    req.authSession = decoded.sid;

    next();
  } catch (e: unknown) {
    if (
      e instanceof Error &&
      e.message !== "No Access Token" &&
      e.message !== "No User"
    ) {
      console.log("\nAuthorization Middleware Error:", e.message);
    }

    res.status(401).send("Error Authenticating");
  }
};

export default auth;
