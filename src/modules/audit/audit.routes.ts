// src/modules/audit/audit.routes.ts
import { Router, Request, Response } from "express";
import { AuditService } from "./audit.service";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";

const router = Router();

router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);
router.use(AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"));

/**
 * GET /api/audit/logs
 */
router.get(
  "/logs",
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const userId = req.query.userId as string | undefined;
    const action = req.query.action as string | undefined;
    const resource = req.query.resource as string | undefined;
    const dateFrom = req.query.dateFrom
      ? new Date(req.query.dateFrom as string)
      : undefined;
    const dateTo = req.query.dateTo
      ? new Date(req.query.dateTo as string)
      : undefined;
    const search = req.query.search as string | undefined;

    const result = await AuditService.getLogs(page, limit, {
      userId,
      action,
      resource,
      dateFrom,
      dateTo,
      search,
    });
    res.json({ success: true, ...result });
  }),
);

/**
 * GET /api/audit/logs/:id
 */
router.get(
  "/logs/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const log = await AuditService.getLogById(req.params.id as string);
    res.json({ success: true, data: log });
  }),
);

/**
 * GET /api/audit/stats
 */
router.get(
  "/stats",
  asyncHandler(async (req: Request, res: Response) => {
    const days = parseInt(req.query.days as string) || 30;
    const stats = await AuditService.getStats(days);
    res.json({ success: true, data: stats });
  }),
);

export default router;
