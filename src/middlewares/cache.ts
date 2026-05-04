// src/middlewares/cache.ts
import { Request, Response, NextFunction } from "express";

const getCacheControlValue = (req: Request): string => {
  const maxAge = Number(process.env.API_CACHE_MAX_AGE || "0");

  if (req.method === "GET" || req.method === "HEAD") {
    return `private, max-age=${Number.isFinite(maxAge) ? maxAge : 0}, must-revalidate`;
  }

  return "no-store";
};

export const cacheControlMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const cacheControl = getCacheControlValue(req);
  res.setHeader("Cache-Control", cacheControl);
  res.setHeader("Vary", "Authorization, Accept-Encoding");

  if (cacheControl.includes("no-store") || cacheControl.includes("must-revalidate")) {
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }

  next();
};