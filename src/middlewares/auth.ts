// src/middlewares/auth.ts
import { Request, Response, NextFunction } from "express";
import { JWTService } from "@utils/jwt";
import { logger } from "@utils/logger";
import prisma from "@config/database";

export interface AuthenticatedRequest extends Request {
  userId?: string;
  user?: any;
  token?: string;
}

export class AuthMiddleware {
  /**
   * Verify JWT token
   */
  static verify = (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res
          .status(401)
          .json({ error: "Missing or invalid authorization header" });
      }

      const token = authHeader.substring(7);
      const payload = JWTService.verifyAccessToken(token);

      if (!payload) {
        return res.status(401).json({ error: "Invalid or expired token" });
      }

      (req as AuthenticatedRequest).userId = payload.userId;
      (req as AuthenticatedRequest).token = token;
      return next();
    } catch (error) {
      logger.error(error, "Auth middleware error");
      return res.status(401).json({ error: "Authentication failed" });
    }
  };

  /**
   * Verify JWT token and load user from database
   */
  static verifyAndLoadUser = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res
          .status(401)
          .json({ error: "Missing or invalid authorization header" });
      }

      const token = authHeader.substring(7);
      const payload = JWTService.verifyAccessToken(token);

      if (!payload) {
        return res.status(401).json({ error: "Invalid or expired token" });
      }

      const user = await prisma.user.findUnique({
        where: { id: payload.userId },
      });
      if (!user) {
        return res.status(401).json({ error: "User not found" });
      }

      if (user.status !== "ACTIVE") {
        return res.status(403).json({ error: `Account is ${user.status}` });
      }

      if (user.accountStatus !== "ACTIVE") {
        return res
          .status(403)
          .json({ error: `Account is ${user.accountStatus}` });
      }

      if ((user as any).isBlocked) {
        return res.status(403).json({ error: "Account is blocked" });
      }

      (req as AuthenticatedRequest).userId = payload.userId;
      (req as AuthenticatedRequest).user = user;
      (req as AuthenticatedRequest).token = token;
      return next();
    } catch (error) {
      logger.error(error, "Auth middleware error");
      return res.status(401).json({ error: "Authentication failed" });
    }
  };

  /**
   * Require specific role
   */
  static requireRole = (...allowedRoles: string[]) => {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        const authReq = req as AuthenticatedRequest;
        if (!authReq.userId) {
          return res.status(401).json({ error: "Not authenticated" });
        }

        const user = await prisma.user.findUnique({
          where: { id: authReq.userId },
        });
        if (!user || !allowedRoles.includes(user.role)) {
          return res.status(403).json({ error: "Insufficient permissions" });
        }

        if ((user as any).isBlocked) {
          return res.status(403).json({ error: "Account is blocked" });
        }

        return next();
      } catch (error) {
        logger.error(error, "Role check error");
        return res.status(403).json({ error: "Permission denied" });
      }
    };
  };
}
