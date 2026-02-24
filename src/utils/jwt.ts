// src/utils/jwt.ts
import jwt, { JwtPayload, Secret, SignOptions } from "jsonwebtoken";
import { logger } from "./logger";

interface TokenPayload extends JwtPayload {
  userId: string;
  email: string;
  role: string;
  iat?: number;
  exp?: number;
}

export class JWTService {
  /**
   * Generate access token (short-lived)
   */
  static generateAccessToken(
    payload: Omit<TokenPayload, "iat" | "exp">,
  ): string {
    const secret: Secret = process.env.JWT_SECRET || "secret";
    const options: SignOptions = {
      expiresIn: (process.env.JWT_EXPIRY || "15m") as SignOptions["expiresIn"],
      algorithm: "HS256",
    };
    return jwt.sign(payload, secret, options);
  }

  /**
   * Generate refresh token (long-lived)
   */
  static generateRefreshToken(
    payload: Omit<TokenPayload, "iat" | "exp">,
  ): string {
    const secret: Secret = process.env.JWT_REFRESH_SECRET || "refresh_secret";
    const options: SignOptions = {
      expiresIn: (process.env.JWT_REFRESH_EXPIRY ||
        "7d") as SignOptions["expiresIn"],
      algorithm: "HS256",
    };
    return jwt.sign(payload, secret, options);
  }

  /**
   * Verify and decode access token
   */
  static verifyAccessToken(token: string): TokenPayload | null {
    try {
      return jwt.verify(
        token,
        process.env.JWT_SECRET || "secret",
      ) as TokenPayload;
    } catch (error) {
      logger.warn({ token: token.slice(0, 20), error }, "Invalid access token");
      return null;
    }
  }

  /**
   * Verify and decode refresh token
   */
  static verifyRefreshToken(token: string): TokenPayload | null {
    try {
      return jwt.verify(
        token,
        process.env.JWT_REFRESH_SECRET || "refresh_secret",
      ) as TokenPayload;
    } catch (error) {
      logger.warn({ error }, "Invalid refresh token");
      return null;
    }
  }

  /**
   * Refresh access token using refresh token
   */
  static refreshAccessToken(
    refreshToken: string,
  ): { accessToken: string } | null {
    const payload = this.verifyRefreshToken(refreshToken);
    if (!payload) return null;

    const newAccessToken = this.generateAccessToken({
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
    });

    return { accessToken: newAccessToken };
  }

  /**
   * Decode token without verification (for debugging)
   */
  static decodeToken(token: string): TokenPayload | null {
    try {
      return jwt.decode(token) as TokenPayload;
    } catch {
      return null;
    }
  }
}
