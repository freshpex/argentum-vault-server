// src/middlewares/security.ts
import { Request, Response, NextFunction } from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { logger } from "@utils/logger";
import crypto from "crypto";

/**
 * CORS middleware configuration
 */
export const corsMiddleware = cors({
  origin: (incomingOrigin: string | undefined, callback: any) => {
    const raw = process.env.CORS_ORIGIN || "argentumvault.vercel.app" || "http://localhost:5173" || "http://localhost:3000";
    const allowed = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.replace(/\/+$/, ""));
      
    if (!incomingOrigin) return callback(null, true);

    const normalizedIncoming = incomingOrigin.replace(/\/+$/, "");
    if (allowed.includes(normalizedIncoming)) return callback(null, true);

    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID"],
  optionsSuccessStatus: 200,
  maxAge: 86400, // 24 hours
});

/**
 * Helmet security headers
 */
export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
  hsts: {
    maxAge: 31536000, // 1 year
    includeSubDomains: true,
    preload: true,
  },
  frameguard: { action: "deny" },
  noSniff: true,
  xssFilter: true,
});

/**
 * Rate limiting
 */
export const createRateLimiter = (
  windowMs: number = 15 * 60 * 1000, // 15 minutes
  maxRequests: number = 100,
) => {
  return rateLimit({
    windowMs,
    max: maxRequests,
    message: "Too many requests, please try again later",
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
      // Skip rate limiting for health checks
      return req.path === "/health";
    },
    handler: (req, res) => {
      logger.warn(
        {
          ip: req.ip,
          path: req.path,
          method: req.method,
        },
        "Rate limit exceeded",
      );
      res.status(429).json({
        error: "Too many requests",
        code: "RATE_LIMIT_EXCEEDED",
        retryAfter: (req as any).rateLimit?.resetTime,
      });
    },
  });
};

/**
 * Request ID middleware for tracing
 */
export const requestIdMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  (req as any).requestId = crypto.randomUUID();
  res.setHeader("X-Request-ID", (req as any).requestId);
  next();
};

/**
 * Input sanitization middleware
 */
export const sanitizationMiddleware = (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  // Remove dangerous characters from strings
  const sanitize = (str: any): any => {
    if (typeof str === "string") {
      return str
        .replace(/<script[^>]*>.*?<\/script>/gi, "")
        .replace(/javascript:/gi, "")
        .replace(/on\w+\s*=/gi, "");
    }
    if (Array.isArray(str)) {
      return str.map(sanitize);
    }
    if (typeof str === "object" && str !== null) {
      return Object.keys(str).reduce((acc, key) => {
        acc[key] = sanitize(str[key]);
        return acc;
      }, {} as any);
    }
    return str;
  };

  if (req.body) req.body = sanitize(req.body);
  if (req.query) req.query = sanitize(req.query);
  if (req.params) req.params = sanitize(req.params);

  next();
};

/**
 * Brute force protection for login
 */
export class BruteForceProtection {
  private static attempts = new Map<
    string,
    { count: number; timestamp: number }
  >();

  static check(
    identifier: string,
    maxAttempts: number = 5,
    windowMs: number = 15 * 60 * 1000,
  ): boolean {
    const now = Date.now();
    const record = this.attempts.get(identifier);

    // Reset if window has passed
    if (record && now - record.timestamp > windowMs) {
      this.attempts.delete(identifier);
      return true;
    }

    // Check if max attempts exceeded
    if (record && record.count >= maxAttempts) {
      return false;
    }

    // Increment attempt
    if (record) {
      record.count++;
    } else {
      this.attempts.set(identifier, { count: 1, timestamp: now });
    }

    return true;
  }

  static reset(identifier: string) {
    this.attempts.delete(identifier);
  }
}
