// src/modules/fraud/fraud.routes.ts
import { Router, Request, Response } from "express";
import { z } from "zod";
import { FraudService } from "./fraud.service";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";

const router = Router();

router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);
router.use(AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"));

/**
 * GET /api/fraud/alerts
 */
router.get(
  "/alerts",
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const level = req.query.level as string | undefined;
    const action = req.query.action as string | undefined;
    const userId = req.query.userId as string | undefined;

    const result = await FraudService.getAlerts(page, limit, {
      level,
      action,
      userId,
    });
    res.json({ success: true, ...result });
  }),
);

/**
 * PATCH /api/fraud/alerts/:id/review
 */
router.patch(
  "/alerts/:id/review",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      action: z.enum(["ALLOW", "BLOCK", "ESCALATE"]),
      notes: z.string().min(1).max(1000),
    });
    const data = schema.parse(req.body);
    const alert = await FraudService.reviewAlert(
      req.params.id as string,
      req.user!.id,
      data,
    );
    res.json({ success: true, data: alert });
  }),
);

export default router;
