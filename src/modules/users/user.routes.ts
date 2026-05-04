// src/modules/users/user.routes.ts
import { Router, Request, Response } from "express";
import { z } from "zod";
import { UserService } from "./user.service";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";
import { UserRole, UserStatus, KYCStatus } from "@prisma/client";

const router = Router();

router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);

//  Customer Routes 

/**
 * GET /api/users/me
 */
router.get(
  "/me",
  asyncHandler(async (req: Request, res: Response) => {
    const profile = await UserService.getProfile(req.user!.id);
    res.json({ success: true, data: profile });
  }),
);

/**
 * PATCH /api/users/me
 */
router.patch(
  "/me",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      firstName: z.string().min(2).max(50).optional(),
      lastName: z.string().min(2).max(50).optional(),
      phone: z.string().min(10).max(20).optional(),
      dateOfBirth: z.coerce.date().optional(),
    });
    const data = schema.parse(req.body);
    const profile = await UserService.updateProfile(req.user!.id, data);
    res.json({ success: true, data: profile });
  }),
);

/**
 * PUT /api/users/me/address
 */
router.put(
  "/me/address",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      line1: z.string().min(1).max(200),
      line2: z.string().max(200).optional(),
      city: z.string().min(1).max(100),
      state: z.string().min(1).max(100),
      postalCode: z.string().min(3).max(20),
      country: z.string().min(1).max(100),
    });
    const data = schema.parse(req.body);
    const address = await UserService.updateAddress(req.user!.id, data);
    res.json({ success: true, data: address });
  }),
);

router.get(
  "/me/security",
  asyncHandler(async (req: Request, res: Response) => {
    const data = await UserService.getSecurityOverview(req.user!.id);
    res.json({ success: true, data });
  }),
);

router.delete(
  "/me/security/sessions/:sessionId",
  asyncHandler(async (req: Request, res: Response) => {
    await UserService.revokeSession(
      req.user!.id,
      req.params.sessionId as string,
    );
    res.json({ success: true });
  }),
);

router.post(
  "/me/security/sessions/revoke-all",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ keepSessionId: z.string().optional() });
    const data = schema.parse(req.body || {});
    await UserService.revokeAllSessions(req.user!.id, data.keepSessionId);
    res.json({ success: true });
  }),
);

router.delete(
  "/me/security/devices/:deviceId",
  asyncHandler(async (req: Request, res: Response) => {
    await UserService.removeTrustedDevice(
      req.user!.id,
      req.params.deviceId as string,
    );
    res.json({ success: true });
  }),
);

router.post(
  "/me/security/change-password",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(12),
    });
    const data = schema.parse(req.body);
    await UserService.changePassword(
      req.user!.id,
      data.currentPassword,
      data.newPassword,
    );
    res.json({ success: true });
  }),
);

router.post(
  "/me/security/pin",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      pin: z.string().min(4).max(8),
      currentPin: z.string().min(4).max(8).optional(),
    });
    const data = schema.parse(req.body);
    const result = await UserService.setTransactionPin(
      req.user!.id,
      data.pin,
      data.currentPin,
    );
    res.json({ success: true, data: result });
  }),
);

/**
 * GET /api/users/me/notifications
 */
router.get(
  "/me/notifications",
  asyncHandler(async (req: Request, res: Response) => {
    const prefs = await UserService.getNotificationPreferences(req.user!.id);
    res.json({ success: true, data: prefs });
  }),
);

/**
 * PUT /api/users/me/notifications
 */
router.put(
  "/me/notifications",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.array(
      z.object({
        type: z.string(),
        channel: z.string(),
        enabled: z.boolean(),
      }),
    );
    const data = schema.parse(req.body);
    const prefs = await UserService.updateNotificationPreferences(
      req.user!.id,
      data,
    );
    res.json({ success: true, data: prefs });
  }),
);

//  Admin Routes 

/**
 * GET /api/users/admin/list
 */
router.get(
  "/admin/list",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const role = req.query.role as UserRole | undefined;
    const status = req.query.status as UserStatus | undefined;
    const kycStatus = req.query.kycStatus as KYCStatus | undefined;
    const search = req.query.search as string | undefined;

    const result = await UserService.listUsers(page, limit, {
      role,
      status,
      kycStatus,
      search,
    });
    res.json({ success: true, ...result });
  }),
);

/**
 * GET /api/users/admin/:id
 */
router.get(
  "/admin/:id",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const user = await UserService.getUserById(req.params.id as string);
    res.json({ success: true, data: user });
  }),
);

/**
 * PATCH /api/users/admin/:id/status
 */
router.patch(
  "/admin/:id/status",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      status: z.nativeEnum(UserStatus),
      reason: z.string().max(500).optional(),
    });
    const data = schema.parse(req.body);
    const user = await UserService.updateUserStatus(
      req.params.id as string,
      data.status,
      data.reason,
      req.user!.id,
    );
    res.json({ success: true, data: user });
  }),
);

/**
 * PATCH /api/users/admin/:id/kyc
 */
router.patch(
  "/admin/:id/kyc",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      kycStatus: z.nativeEnum(KYCStatus),
      notes: z.string().max(1000).optional(),
    });
    const data = schema.parse(req.body);
    const user = await UserService.updateKYCStatus(
      req.params.id as string,
      data.kycStatus,
      req.user!.id,
      data.notes,
    );
    res.json({ success: true, data: user });
  }),
);

export default router;
