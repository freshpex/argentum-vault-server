// src/middlewares/security.ts
import { Request, Response, NextFunction } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { logger } from "@utils/logger";
import crypto from "crypto";

/**
 * CORS middleware configuration
 */
// const DEFAULT_ORIGINS = [
//   "https://argentumvault.vercel.app",
//   "https://firstmax.vercel.app",
//   "https://firstmaxenterprise.vercel.app",
//   "https://*.vercel.app",
//   "http://localhost:5173",
//   "http://localhost:3000",
// ];
const DEFAULT_ALLOWED_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"];
const DEFAULT_ALLOWED_HEADERS = [
  "Content-Type",
  "Authorization",
  "X-Request-ID",
  "Accept",
  "Origin",
  "X-Requested-With",
];

export const corsMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const requestOrigin = req.headers.origin;

  // if (requestOrigin && DEFAULT_ORIGINS.includes(requestOrigin)) {
  if (requestOrigin) {
    res.setHeader("Access-Control-Allow-Origin", requestOrigin);
    res.append("Vary", "Origin");
  } else {
    // Non-browser clients may omit Origin; keep permissive behavior.
    res.setHeader("Access-Control-Allow-Origin", "*");
  }

  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader(
    "Access-Control-Allow-Methods",
    DEFAULT_ALLOWED_METHODS.join(", "),
  );

  const requestedHeaders = req.headers["access-control-request-headers"];
  if (typeof requestedHeaders === "string" && requestedHeaders.trim().length > 0) {
    res.setHeader("Access-Control-Allow-Headers", requestedHeaders);
  } else {
    res.setHeader(
      "Access-Control-Allow-Headers",
      DEFAULT_ALLOWED_HEADERS.join(", "),
    );
  }

  res.setHeader("Access-Control-Expose-Headers", "X-Request-ID");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  return next();
};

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
  frameguard: { action: "sameorigin" },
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
