// src/modules/auth/auth.service.ts
import prisma from "@config/database";
import { PasswordService } from "@utils/password";
import { JWTService } from "@utils/jwt";
import { logger } from "@utils/logger";
import {
  registrationSchema,
  loginSchema,
  RegistrationInput,
  LoginInput,
} from "@utils/validation";
import { v4 as uuidv4 } from "uuid";
import speakeasy from "speakeasy";

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    role?: string;
    status?: string;
    accountStatus?: string;
    kycStatus?: string;
    mfaEnabled?: boolean;
    avatarKey?: string | null;
    hasTransactionPin?: boolean;
  };
}

/**
 * Authentication Service
 * Handles user registration, login, MFA, and token management
 */
export class AuthService {
  /**
   * Register new user
   */
  static async register(input: RegistrationInput) {
    try {
      // Validate input
      const validated = registrationSchema.parse(input);

      // Check if user exists
      const existingUser = await prisma.user.findFirst({
        where: {
          OR: [{ email: validated.email }, { phone: validated.phone }],
        },
      });

      if (existingUser) {
        throw new Error("Email or phone already registered");
      }

      // Hash password
      const passwordHash = await PasswordService.hash(validated.password);

      // Create user
      const user = await prisma.user.create({
        data: {
          email: validated.email,
          passwordHash,
          firstName: validated.firstName,
          lastName: validated.lastName,
          dateOfBirth: validated.dateOfBirth,
          phone: validated.phone,
          status: "PENDING_VERIFICATION",
          accountStatus: "ACTIVE",
          role: "CUSTOMER",
        },
      });

      logger.info({ userId: user.id, email: user.email }, "User registered");

      return {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        status: user.status,
      };
    } catch (error) {
      logger.error(error, "Registration failed");
      throw error;
    }
  }

  /**
   * Login user
   */
  static async login(
    input: LoginInput,
    ipAddress: string,
    userAgent: string,
  ): Promise<AuthResponse> {
    try {
      // Validate input
      const validated = loginSchema.parse(input);

      // Find user
      const user = await prisma.user.findUnique({
        where: { email: validated.email },
      });

      if (!user) {
        logger.warn(
          { email: validated.email },
          "Login attempt - user not found",
        );

        // Log failed attempt
        await prisma.loginAttempt.create({
          data: {
            email: validated.email,
            ipAddress,
            userAgent,
            success: false,
            reason: "USER_NOT_FOUND",
          },
        });

        throw new Error("Invalid credentials");
      }

      // Check account status
      if (user.status !== "ACTIVE") {
        throw new Error(`Account is ${user.status}`);
      }

      if (user.accountStatus !== "ACTIVE") {
        throw new Error(`Account is ${user.accountStatus}`);
      }

      if ((user as any).isBlocked) {
        throw new Error("Account is blocked");
      }

      // Verify password
      const isValidPassword = await PasswordService.verify(
        validated.password,
        user.passwordHash,
      );

      if (!isValidPassword) {
        logger.warn({ userId: user.id }, "Login attempt - invalid password");

        await prisma.loginAttempt.create({
          data: {
            userId: user.id,
            email: user.email,
            ipAddress,
            userAgent,
            success: false,
            reason: "INVALID_PASSWORD",
          },
        });

        throw new Error("Invalid credentials");
      }

      // Check MFA if enabled
      if (user.mfaEnabled && !validated.mfaToken) {
        return {
          accessToken: "",
          refreshToken: "",
          user: {
            id: user.id,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
          },
        } as any; // This would trigger client-side MFA request
      }

      if (user.mfaEnabled && validated.mfaToken) {
        const isValidMFA = speakeasy.totp.verify({
          secret: user.mfaSecret!,
          encoding: "base32",
          token: validated.mfaToken,
          window: parseInt(process.env.TOTP_WINDOW || "1"),
        });

        if (!isValidMFA) {
          throw new Error("Invalid MFA token");
        }
      }

      // Generate tokens
      const accessToken = JWTService.generateAccessToken({
        userId: user.id,
        email: user.email,
        role: user.role,
      });

      const refreshToken = JWTService.generateRefreshToken({
        userId: user.id,
        email: user.email,
        role: user.role,
      });

      // Create session
      await prisma.session.create({
        data: {
          userId: user.id,
          token: accessToken,
          refreshToken,
          ipAddress,
          userAgent,
          deviceFingerprint: this.generateDeviceFingerprint(
            ipAddress,
            userAgent,
          ),
          expiresAt: new Date(Date.now() + 15 * 60 * 1000), // 15 minutes
        },
      });

      // Log successful login
      await prisma.loginAttempt.create({
        data: {
          userId: user.id,
          email: user.email,
          ipAddress,
          userAgent,
          success: true,
        },
      });

      // Update last login
      await prisma.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: new Date(),
          lastLoginIP: ipAddress,
        },
      });

      logger.info({ userId: user.id }, "User logged in");

      return {
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          status: user.status,
          accountStatus: user.accountStatus,
          kycStatus: user.kycStatus,
          mfaEnabled: user.mfaEnabled,
          avatarKey: user.avatarKey ?? null,
          hasTransactionPin: Boolean(user.transactionPinHash),
        },
      };
    } catch (error) {
      logger.error(error, "Login failed");
      throw error;
    }
  }

  /**
   * Setup MFA for user
   */
  static async setupMFA(userId: string) {
    try {
      const secret = speakeasy.generateSecret({
        name: `Argentum Vault (${userId})`,
        length: 32,
      });

      // Generate backup codes
      const backupCodes = Array.from({ length: 10 }, () =>
        uuidv4().replace(/-/g, "").slice(0, 8),
      );

      await prisma.user.update({
        where: { id: userId },
        data: {
          mfaSecret: secret.base32,
          mfaBackupCodes: backupCodes,
        },
      });

      return {
        secret: secret.base32,
        qrCode: secret.otpauth_url,
        backupCodes,
      };
    } catch (error) {
      logger.error(error, "MFA setup failed");
      throw error;
    }
  }

  /**
   * Enable MFA for user
   */
  static async enableMFA(userId: string, mfaToken: string): Promise<boolean> {
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { mfaSecret: true },
      });

      if (!user?.mfaSecret) {
        throw new Error("MFA not initialized");
      }

      const isValid = speakeasy.totp.verify({
        secret: user.mfaSecret,
        encoding: "base32",
        token: mfaToken,
        window: 1,
      });

      if (!isValid) {
        throw new Error("Invalid MFA token");
      }

      await prisma.user.update({
        where: { id: userId },
        data: { mfaEnabled: true },
      });

      logger.info({ userId }, "MFA enabled");
      return true;
    } catch (error) {
      logger.error(error, "MFA enable failed");
      throw error;
    }
  }

  /**
   * Refresh access token
   */
  static async refreshToken(
    refreshToken: string,
  ): Promise<{ accessToken: string }> {
    try {
      const result = JWTService.refreshAccessToken(refreshToken);

      if (!result) {
        throw new Error("Invalid refresh token");
      }

      return result;
    } catch (error) {
      logger.error(error, "Token refresh failed");
      throw error;
    }
  }

  /**
   * Logout user (revoke session)
   */
  static async logout(userId: string, token: string) {
    try {
      await prisma.session.updateMany({
        where: { userId, token },
        data: { isRevoked: true, revokedAt: new Date() },
      });

      logger.info({ userId }, "User logged out");
    } catch (error) {
      logger.error(error, "Logout failed");
      throw error;
    }
  }

  /**
   * Generate device fingerprint for security
   */
  private static generateDeviceFingerprint(
    ipAddress: string,
    userAgent: string,
  ): string {
    const crypto = require("crypto");
    return crypto
      .createHash("sha256")
      .update(`${ipAddress}:${userAgent}`)
      .digest("hex");
  }
}
