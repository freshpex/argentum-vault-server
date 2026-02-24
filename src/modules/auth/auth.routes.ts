// src/modules/auth/auth.routes.ts
import { Router, Request, Response } from "express";
import { AuthService } from "./auth.service";
import { AuthMiddleware, AuthenticatedRequest } from "@middlewares/auth";
import { asyncHandler, APIError } from "@middlewares/errorHandler";
import { BruteForceProtection } from "@middlewares/security";
import { logger } from "@utils/logger";

const router = Router();

/**
 * POST /auth/register
 * Register new user
 */
router.post(
  "/register",
  asyncHandler(async (req: Request, res: Response) => {
    const {
      email,
      password,
      firstName,
      lastName,
      dateOfBirth,
      phone,
      agreeToTerms,
    } = req.body;

    try {
      const user = await AuthService.register({
        email,
        password,
        firstName,
        lastName,
        dateOfBirth,
        phone,
        agreeToTerms,
      });

      res.status(201).json({
        success: true,
        message: "Registration successful",
        user,
      });
    } catch (error) {
      const message = (error as Error).message;
      throw new APIError(400, "REGISTRATION_FAILED", message);
    }
  }),
);

/**
 * POST /auth/login
 * Login user
 */
router.post(
  "/login",
  asyncHandler(async (req: Request, res: Response) => {
    const { email, password, mfaToken } = req.body;
    const ipAddress = req.ip || "unknown";
    const userAgent = req.get("user-agent") || "unknown";

    // Brute force protection
    if (!BruteForceProtection.check(email, 5, 15 * 60 * 1000)) {
      logger.warn({ email }, "Login attempts limit exceeded");
      throw new APIError(
        429,
        "TOO_MANY_ATTEMPTS",
        "Too many login attempts. Please try again later.",
      );
    }

    try {
      const result = await AuthService.login(
        { email, password, mfaToken },
        ipAddress,
        userAgent,
      );

      if (!result.accessToken) {
        // MFA required
        return res.status(200).json({
          success: false,
          mfaRequired: true,
          message: "MFA token required",
        });
      }

      res.cookie("refreshToken", result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });

      BruteForceProtection.reset(email);

      return res.status(200).json({
        success: true,
        accessToken: result.accessToken,
        user: result.user,
      });
    } catch (error) {
      const message = (error as Error).message;
      throw new APIError(401, "LOGIN_FAILED", message);
    }
  }),
);

/**
 * POST /auth/refresh
 * Refresh access token
 */
router.post(
  "/refresh",
  asyncHandler(async (req: Request, res: Response) => {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      throw new APIError(
        400,
        "MISSING_REFRESH_TOKEN",
        "Refresh token required",
      );
    }

    try {
      const result = await AuthService.refreshToken(refreshToken);
      res.status(200).json({
        success: true,
        accessToken: result.accessToken,
      });
    } catch (error) {
      throw new APIError(401, "REFRESH_FAILED", "Failed to refresh token");
    }
  }),
);

/**
 * POST /auth/mfa/setup
 * Setup MFA for authenticated user
 */
router.post(
  "/mfa/setup",
  AuthMiddleware.verify,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    if (!req.userId) {
      throw new APIError(401, "NOT_AUTHENTICATED", "Not authenticated");
    }

    try {
      const result = await AuthService.setupMFA(req.userId);
      res.status(200).json({
        success: true,
        secret: result.secret,
        qrCode: result.qrCode,
        backupCodes: result.backupCodes,
      });
    } catch (error) {
      throw new APIError(500, "MFA_SETUP_FAILED", "Failed to setup MFA");
    }
  }),
);

/**
 * POST /auth/mfa/enable
 * Enable MFA for authenticated user
 */
router.post(
  "/mfa/enable",
  AuthMiddleware.verify,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { mfaToken } = req.body;

    if (!req.userId) {
      throw new APIError(401, "NOT_AUTHENTICATED", "Not authenticated");
    }

    if (!mfaToken) {
      throw new APIError(400, "MISSING_MFA_TOKEN", "MFA token required");
    }

    try {
      await AuthService.enableMFA(req.userId, mfaToken);
      res.status(200).json({
        success: true,
        message: "MFA enabled successfully",
      });
    } catch (error) {
      throw new APIError(400, "MFA_ENABLE_FAILED", (error as Error).message);
    }
  }),
);

/**
 * POST /auth/logout
 * Logout user
 */
router.post(
  "/logout",
  AuthMiddleware.verify,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    if (!req.userId || !req.token) {
      throw new APIError(401, "NOT_AUTHENTICATED", "Not authenticated");
    }

    try {
      await AuthService.logout(req.userId, req.token);
      res.clearCookie("refreshToken");
      res.status(200).json({
        success: true,
        message: "Logged out successfully",
      });
    } catch (error) {
      throw new APIError(500, "LOGOUT_FAILED", "Failed to logout");
    }
  }),
);

export default router;
