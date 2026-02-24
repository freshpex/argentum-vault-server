// src/modules/notifications/notification.routes.ts
import { Router, Request, Response } from "express";
import { NotificationService } from "./notification.service";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";

const router = Router();

router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);

/**
 * GET /api/notifications
 */
router.get(
  "/",
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 50);
    const unreadOnly = req.query.unreadOnly === "true";

    const result = await NotificationService.getUserNotifications(
      req.user!.id,
      page,
      limit,
      unreadOnly,
    );
    res.json({ success: true, ...result });
  }),
);

/**
 * PATCH /api/notifications/:id/read
 */
router.patch(
  "/:id/read",
  asyncHandler(async (req: Request, res: Response) => {
    // params.id can be string|string[], cast to string as in other routes
    await NotificationService.markAsRead(req.params.id as string, req.user!.id);
    res.json({ success: true, message: "Notification marked as read" });
  }),
);

/**
 * PATCH /api/notifications/read-all
 */
router.patch(
  "/read-all",
  asyncHandler(async (req: Request, res: Response) => {
    await NotificationService.markAllAsRead(req.user!.id);
    res.json({ success: true, message: "All notifications marked as read" });
  }),
);

/**
 * DELETE /api/notifications/:id
 */
router.delete(
  "/:id",
  asyncHandler(async (req: Request, res: Response) => {
    // ensure id is treated as a string
    await NotificationService.deleteNotification(
      req.params.id as string,
      req.user!.id,
    );
    res.json({ success: true, message: "Notification deleted" });
  }),
);

export default router;
