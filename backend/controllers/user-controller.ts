import env from "../enviroment/env";
import UserService from "../services/user-service/user-service";
import { NextFunction, Request, Response } from "express";
import { UserInterface } from "../models/user-model";
import { newSessionID } from "../utils/sessionID";
import {
  createLoginCookie,
  createLogoutCookie,
} from "../cookies/create-cookies";
import NotFoundError from "../utils/NotFoundError";
import InternalServerError from "../utils/InternalServerError";
import { rotateRefreshEntry } from "../middleware/utils/session";
import { lockKey, takeLock, transaction } from "../db/postgres/pool";

const UserProvider = new UserService();

type userAccessType = {
  _id: string;
  emailVerified: boolean;
  email: string;
  admin: boolean;
  botChecked: boolean;
  username: string;
};

interface RequestTypeRefresh extends Request {
  user?: UserInterface;
  encryptedToken?: string;
  refreshSession?: { sid?: string; encryptedToken: string };
}

interface RequestType extends Request {
  user?: userAccessType;
  encryptedToken?: string;
  authSession?: string;
}

class UserController {
  constructor() {}

  getUser = async (req: RequestType, res: Response, next: NextFunction) => {
    try {
      const user = req.user!;

      res.send(user);
    } catch (e) {
      next(e);
    }
  };

  login = async (req: RequestType, res: Response, next: NextFunction) => {
    try {
      const body = req.body;

      const currentUUID = req.headers.uuid as string;

      const { user, accessToken, refreshToken } = await UserProvider.login(
        body,
        currentUUID
      );

      createLoginCookie(res, accessToken, refreshToken);

      res.status(200).send({ user });
    } catch (e) {
      next(e);
    }
  };

  getToken = async (
    req: RequestTypeRefresh,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const user = req.user;

      if (!user) throw new NotFoundError("User Not Found");

      const currentUUID = req.headers.uuid as string;
      const presented = req.refreshSession!;

      // The new pair continues the session of the presented token (a token
      // from before sessions had ids starts one). The presented entry is
      // used up first, then the new one is stored, so the new entry is the
      // session's only unused one. Refreshes of one user run one at a time
      // (a transaction holding the user's refresh lock, across server
      // processes), so the browser keeps the cookie of the last stored
      // entry.
      const sid = presented.sid || newSessionID();
      const { accessToken, refreshToken } = await transaction(async () => {
        await takeLock(lockKey("refresh", user._id));
        const rotated = await rotateRefreshEntry(
          user._id,
          presented.encryptedToken,
          sid
        );
        if (!rotated) return { accessToken: "", refreshToken: "" };
        return user.generateAuthToken(currentUUID, sid);
      });

      if (!accessToken || !refreshToken) {
        res.status(401).send("Error Refreshing Token");
        return;
      }

      createLoginCookie(res, accessToken, refreshToken);

      res.status(201).send();
    } catch (e) {
      next(e);
    }
  };

  logout = async (req: RequestType, res: Response, next: NextFunction) => {
    if (!req.user) {
      return;
    }

    try {
      const userID = req.user._id;
      const refreshToken = req.cookies["refresh-token"];

      await UserProvider.logout(userID, refreshToken, req.authSession);

      createLogoutCookie(res);

      res.send();
    } catch (e) {
      createLogoutCookie(res);
      next(e);
    }
  };

  logoutAll = async (req: RequestType, res: Response, next: NextFunction) => {
    if (!req.user) return;

    try {
      const userID = req.user._id;

      await UserProvider.logoutAll(userID);

      createLogoutCookie(res);

      res.send();
    } catch (e) {
      next(e);
    }
  };

  createUser = async (req: RequestType, res: Response, next: NextFunction) => {
    try {
      const currentUUID = req.headers.uuid as string;

      const { user, accessToken, refreshToken, emailSent } =
        await UserProvider.create(req.body, currentUUID);

      createLoginCookie(res, accessToken, refreshToken);

      res.status(201).send({ user, emailSent });
    } catch (e) {
      next(e);
    }
  };

  changePassword = async (
    req: RequestType,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      return;
    }

    try {
      const userID = req.user._id;
      const oldPassword = req.body.oldPassword;
      const newPassword = req.body.newPassword;
      const oldRefreshToken = req.cookies["refresh-token"];

      const currentUUID = req.headers.uuid as string;

      const { accessToken, refreshToken } = await UserProvider.changePassword(
        userID,
        oldPassword,
        newPassword,
        oldRefreshToken,
        currentUUID
      );

      createLoginCookie(res, accessToken, refreshToken);

      res.send();
    } catch (e) {
      next(e);
    }
  };

  getUserDetailed = async (
    req: RequestType,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      return;
    }

    try {
      const userID = req.user._id;

      const userDetailed = await UserProvider.getUserDetailed(userID);

      res.send(userDetailed);
    } catch (e) {
      next(e);
    }
  };

  verifyEmail = async (req: RequestType, res: Response, next: NextFunction) => {
    try {
      const verifyToken = req.body.emailToken;

      const currentUUID = req.headers.uuid as string;

      const user = await UserProvider.verifyEmail(verifyToken);

      const { accessToken, refreshToken } = await user.generateAuthToken(
        currentUUID
      );

      createLoginCookie(res, accessToken, refreshToken);

      res.send();
    } catch (e) {
      next(e);
    }
  };

  resendVerifyEmail = async (
    req: RequestType,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      return;
    }

    try {
      const userID = req.user._id;

      await UserProvider.resendVerifyEmail(userID);

      res.send();
    } catch (e) {
      next(e);
    }
  };

  sendPasswordReset = async (
    req: RequestType,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const email = req.body.email;

      await UserProvider.sendPasswordReset(email);

      res.send();
    } catch (e) {
      next(e);
    }
  };

  resetPassword = async (
    req: RequestType,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const verifyToken = req.body.passwordToken;
      const newPassword = req.body.password;

      await UserProvider.resetPassword(newPassword, verifyToken);

      res.send();
    } catch (e) {
      next(e);
    }
  };
}

export default UserController;
