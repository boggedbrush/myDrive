import { Router } from "express";
import auth from "../middleware/auth";
import UserController from "../controllers/user-controller";
import authRefresh from "../middleware/authRefresh";
import authLogout from "../middleware/authLogout";
import {
  changePasswordValidationRules,
  createAccountValidationRules,
  loginAccountValidationRules,
  resetPasswordValidationRules,
  sendPasswordResetValidationRules,
  verifyEmailValidationRules,
} from "../middleware/user/user-middleware";
import {
  createAccountLimiter,
  emailLimiter,
  loginLimiter,
  refreshLimiter,
} from "../middleware/rate-limit";

const userController = new UserController();

const router = Router();

// GET

router.get("/user-service/user", auth, userController.getUser);

router.get("/user-service/user-detailed", auth, userController.getUserDetailed);

// POST

router.post(
  "/user-service/login",
  loginLimiter,
  loginAccountValidationRules,
  userController.login
);

router.post("/user-service/logout", authLogout, userController.logout);

router.post("/user-service/logout-all", authLogout, userController.logoutAll);

router.post(
  "/user-service/create",
  createAccountLimiter,
  createAccountValidationRules,
  userController.createUser
);

router.post(
  "/user-service/get-token",
  refreshLimiter,
  authRefresh,
  userController.getToken
);

// PATCH

router.patch(
  "/user-service/change-password",
  auth,
  changePasswordValidationRules,
  userController.changePassword
);

router.patch(
  "/user-service/resend-verify-email",
  auth,
  emailLimiter,
  userController.resendVerifyEmail
);

router.patch(
  "/user-service/verify-email",
  emailLimiter,
  verifyEmailValidationRules,
  userController.verifyEmail
);

router.patch(
  "/user-service/reset-password",
  emailLimiter,
  resetPasswordValidationRules,
  userController.resetPassword
);

router.patch(
  "/user-service/send-password-reset",
  emailLimiter,
  sendPasswordResetValidationRules,
  userController.sendPasswordReset
);

export default router;
