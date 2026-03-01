// src/middlewares/errorHandler.ts
import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { logger } from "@utils/logger";

export interface ApiErrorResponse {
  error: string;
  code: string;
  details?: unknown;
  requestId?: string;
}

export class APIError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "APIError";
  }
}

export const errorHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
) => {
  const requestId = (req as any).requestId || "unknown";

  logger.error({
    error: err,
    message: err instanceof Error ? err.message : undefined,
    stack: err instanceof Error ? err.stack : undefined,
    requestId,
  }, "Error occurred");

  // Validation error
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: "Validation error",
      code: "VALIDATION_ERROR",
      details: err.errors.map((e) => ({
        path: e.path.join("."),
        message: e.message,
      })),
      requestId,
    });
  }

  // API error
  if (err instanceof APIError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      details: err.details,
      requestId,
    });
  }

  // Unexpected error
  return res.status(500).json({
    error: "Internal server error",
    code: "INTERNAL_ERROR",
    requestId,
  });
};

export const asyncHandler = (fn: Function) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
