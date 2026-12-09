import jwt from "jsonwebtoken";
import { UserInterface } from "../models/user-model";
import UserDB from "../db/postgres/userDB";
import env from "../enviroment/env";
import { Request, Response, NextFunction } from "express";

const userDB = new UserDB();

interface RequestType extends Request {
  user?: UserInterface;
  token?: string;
  encryptedToken?: string;
  accessTokenStreamVideo?: string;
}

type jwtType = {
  iv: Buffer;
  _id: string;
  time: number;
};

const removeOldTokens = async (
  userID: string,
  uuid: string | undefined,
  oldTime: number
) => {
  try {
    const minusTime = oldTime - 60 * 1000 * 60 * 24;

    uuid = uuid ? uuid : "unknown";

    if (uuid === "unknown") return;

    await userDB.removeOldVideoTokens(userID, uuid, minusTime);
  } catch (e) {
    console.log("cannot remove old tokens", e);
  }
};

const authStreamVideo = async (
  req: RequestType,
  res: Response,
  next: NextFunction
) => {
  try {
    const accessTokenStreamVideo = req.cookies["video-access-token"];
    const currentUUID = req.headers.uuid as string;

    if (!accessTokenStreamVideo) throw new Error("No Access Token");

    const decoded = jwt.verify(
      accessTokenStreamVideo,
      env.passwordAccess!
    ) as jwtType;

    const time = decoded.time;

    const user = await userDB.getUserInfo(decoded._id);

    if (!user) throw new Error("No User");

    const encrpytionKey = user.getEncryptionKey();
    const encryptedToken = user.encryptToken(
      accessTokenStreamVideo,
      encrpytionKey,
      decoded.iv
    );

    const entry = await userDB.getVideoToken(user._id, encryptedToken);

    if (!entry) throw new Error("Access Token Not Found");

    // Issued before a logout everywhere, password change or reset.
    if (user.tokensValidAfter && !(time >= user.tokensValidAfter)) {
      throw new Error("Access Token Not Found");
    }

    // Issued in a session that has ended since (it can be stored after the
    // logout removed the session's video tokens, by a request that was
    // authenticated just before).
    if (
      entry.sid &&
      !(await userDB.hasSession(user._id, entry.sid))
    ) {
      throw new Error("Access Token Not Found");
    }

    await removeOldTokens(user._id, currentUUID, time);

    req.user = user;
    req.accessTokenStreamVideo = encryptedToken;

    next();
  } catch (e) {
    if (
      e instanceof Error &&
      e.message !== "No Access Token" &&
      e.message !== "No User" &&
      e.message !== "Access Token Not Found"
    ) {
      console.log("\nAuthorization Stream Video Middleware Error:", e.message);
    }

    res.status(401).send("Error Authenticating");
  }
};

export default authStreamVideo;
