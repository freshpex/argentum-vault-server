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
const DEFAULT_ORIGINS = [
  "https://argentumvault.vercel.app",
  "https://firstmax.vercel.app",
  "https://firstmaxenterprise.vercel.app",
  "https://*.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
];

const normalizeOrigin = (origin: string): string =>
  origin.trim().replace(/\/$/, "");

const splitOrigins = (value?: string): string[] => {
  if (!value) return [];

  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
};

const originMatchesPattern = (origin: string, pattern: string): boolean => {
  if (!pattern.includes("*")) {
    return origin === pattern;
  }

  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");

  return new RegExp(`^${escaped}$`, "i").test(origin);
};

const getAllowedOrigins = (): string[] => {
  const envOrigins = [
    ...splitOrigins(process.env.CORS_ORIGIN),
    ...splitOrigins(process.env.FRONTEND_URL),
  ];

  return Array.from(
    new Set([...DEFAULT_ORIGINS, ...envOrigins].map(normalizeOrigin)),
  );
};

const isOriginAllowed = (origin: string): boolean => {
  const normalizedOrigin = normalizeOrigin(origin);
  const allowedOrigins = getAllowedOrigins();

  return allowedOrigins.some((allowedOrigin) =>
    originMatchesPattern(normalizedOrigin, allowedOrigin),
  );
};

export const corsMiddleware = cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);

    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }

    logger.warn(
      { origin, allowedOrigins: getAllowedOrigins() },
      "CORS: rejected request from disallowed origin",
    );
    return callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID"],
  exposedHeaders: ["X-Request-ID"],
  preflightContinue: false,
  optionsSuccessStatus: 204,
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
  crossOriginResourcePolicy: { policy: "cross-origin" },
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
     return req.path === "/health" || req.method === "OPTIONS";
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
