import jwt from "jsonwebtoken";
import User, { UserInterface } from "../models/user-model";
import env from "../enviroment/env";
import { Request, Response, NextFunction } from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { revokeSession, ROTATION_GRACE_MS } from "./utils/session";

interface RequestType extends Request {
  user?: UserInterface;
  token?: string;
  encryptedToken?: string;
  refreshSession?: { sid?: string; encryptedToken: string };
}

type jwtType = {
  iv: Buffer;
  _id: string;
  time: number;
  sid?: string;
};

const removeOldTokens = async (
  userID: mongoose.Types.ObjectId,
  uuid: string | undefined,
  oldTime: number
) => {
  try {
    const minusTime = oldTime - 1000 * 60 * 60;
    //const minusTime = oldTime - (1000);

    uuid = uuid ? uuid : "unknown";

    if (uuid === "unknown") return;

    await User.updateOne(
      { _id: userID },
      { $pull: { tokens: { uuid, time: { $lt: minusTime } } } }
    );
  } catch (e) {
    console.log("cannot remove old tokens", e);
  }
};

const authRefresh = async (
  req: RequestType,
  res: Response,
  next: NextFunction
) => {
  try {
    const refreshToken = req.cookies["refresh-token"];
    const currentUUID = req.headers.uuid as string;

    if (!refreshToken) throw new Error("No Refresh Token");

    const decoded = jwt.verify(refreshToken, env.passwordRefresh!) as jwtType;

    const time = decoded.time;

    const user = await User.findById(new ObjectId(decoded._id));

    if (!user) throw new Error("No User");

    const encrpytionKey = user.getEncryptionKey();
    const encryptedToken = user.encryptToken(
      refreshToken,
      encrpytionKey,
      decoded.iv
    );

    const entry = user.tokens.find(
      (token: { token: string }) => token.token === encryptedToken
    );

    if (!entry) {
      // A token of a session whose entry is gone: either the session ended
      // (then this changes nothing), or the entry was rotated long ago and
      // pruned, so this is a reused token like the one below.
      if (decoded.sid) await revokeSession(user._id, decoded.sid);
      throw new Error("Refresh Token Not Found");
    }

    // Already exchanged for a new token: accepted for a short while (the
    // web app can refresh from several requests at once), after that a
    // stolen copy is assumed and the whole session is ended.
    if (entry.rotatedAt && Date.now() - entry.rotatedAt > ROTATION_GRACE_MS) {
      if (entry.sid) await revokeSession(user._id, entry.sid);
      throw new Error("Refresh Token Reused");
    }

    await removeOldTokens(user._id, currentUUID, time);

    req.user = user;
    req.refreshSession = { sid: entry.sid, encryptedToken };

    next();
  } catch (e) {
    if (
      e instanceof Error &&
      e.message !== "No Refresh Token" &&
      e.message !== "No User" &&
      e.message !== "Refresh Token Not Found" &&
      e.message !== "Refresh Token Reused"
    ) {
      console.log("\nAuthorization Refresh Middleware Error:", e.message);
    }

    res.status(401).send("Error Refreshing Token");
  }
};

export default authRefresh;
