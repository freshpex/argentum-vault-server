import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cookieParser from "cookie-parser";
import { logger } from "@utils/logger";
import {
  helmetMiddleware,
  corsMiddleware,
  createRateLimiter,
  requestIdMiddleware,
  sanitizationMiddleware,
} from "@middlewares/security";
import { cacheControlMiddleware } from "@middlewares/cache";
import { errorHandler } from "@middlewares/errorHandler";
import authRoutes from "@modules/auth/auth.routes";
import accountRoutes from "@modules/accounts/account.routes";
import userRoutes from "@modules/users/user.routes";
import notificationRoutes from "@modules/notifications/notification.routes";
import fraudRoutes from "@modules/fraud/fraud.routes";
import complianceRoutes from "@modules/compliance/compliance.routes";
import auditRoutes from "@modules/audit/audit.routes";
import transactionRoutes from "@modules/transactions/transaction.routes";
import cardRoutes from "@modules/cards/card.routes";
import statementRoutes from "@modules/statements/statement.routes";
import adminRoutes from "@modules/admin/admin.routes";

const app = express();
const PORT = process.env.PORT || 3001;

app.set("etag", "strong");

// ============================================================================
// GLOBAL MIDDLEWARE
// ============================================================================

app.use(corsMiddleware);
app.options("*", corsMiddleware);
app.use(helmetMiddleware);

// Request ID for tracing
app.use(requestIdMiddleware);

// Cache-control headers with ETag revalidation
app.use(cacheControlMiddleware);

// Rate limiting
app.use(createRateLimiter(15 * 60 * 1000, 100));

// Body parsing
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));
app.use(cookieParser());

// Input sanitization
app.use(sanitizationMiddleware);

// Request logging
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();

  res.on("finish", () => {
    const duration = Date.now() - start;
    logger.info({
      method: req.method,
      path: req.path,
      status: res.statusCode,
      duration: `${duration}ms`,
      ip: req.ip,
      requestId: (req as any).requestId,
    });
  });

  next();
});

// ============================================================================
// HEALTH CHECK
// ============================================================================

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

app.get("/status", (_req: Request, res: Response) => {
  res.json({
    service: "Argentum Vault Bank API",
    version: "1.0.0",
    environment: process.env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

// ============================================================================
// API ROUTES
// ============================================================================

app.use("/api/auth", authRoutes);
app.use("/api/accounts", accountRoutes);
app.use("/api/users", userRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/fraud", fraudRoutes);
app.use("/api/compliance", complianceRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/cards", cardRoutes);
app.use("/api/statements", statementRoutes);
app.use("/api/admin", adminRoutes);

// ============================================================================
// 404 HANDLER
// ============================================================================

app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: "Not Found",
    code: "NOT_FOUND",
    path: req.path,
  });
});

// ============================================================================
// ERROR HANDLER (must be last)
// ============================================================================

app.use(errorHandler);

// ============================================================================
// SERVER START
// ============================================================================

const isVercelRuntime = process.env.VERCEL === "1";

const server = !isVercelRuntime
  ? app.listen(PORT, () => {
      logger.info(`🏦 Argentum Vault Bank API listening on port ${PORT}`);
      logger.info(`📡 Environment: ${process.env.NODE_ENV}`);
      logger.info(`🔒 CORS enabled for: ${process.env.CORS_ORIGIN}`);
    })
  : undefined;

// Graceful shutdown
process.on("SIGTERM", () => {
  logger.info("SIGTERM received, shutting down gracefully...");
  if (server) {
    server.close(() => {
      logger.info("Server closed");
      process.exit(0);
    });
  }
});

process.on("SIGINT", () => {
  logger.info("SIGINT received, shutting down gracefully...");
  if (server) {
    server.close(() => {
      logger.info("Server closed");
      process.exit(0);
    });
  }
});

export default app;
