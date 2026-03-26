// src/modules/admin/admin.routes.ts
import { Router, Request, Response } from "express";
import { z } from "zod";
import { AdminService } from "./admin.service";
import { AccountService } from "@modules/accounts/account.service";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";

const router = Router();

// All admin routes require authentication + ADMIN role
router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);
router.use(AuthMiddleware.requireRole("ADMIN"));

// ============================================================================
// DASHBOARD ANALYTICS
// ============================================================================

router.get(
  "/analytics",
  asyncHandler(async (_req: Request, res: Response) => {
    const analytics = await AdminService.getDashboardAnalytics();
    res.json({ success: true, data: analytics });
  }),
);

// ============================================================================
// USER MANAGEMENT
// ============================================================================

router.get(
  "/users",
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const role = req.query.role as string | undefined;
    const status = req.query.status as string | undefined;
    const kycStatus = req.query.kycStatus as string | undefined;
    const search = req.query.search as string | undefined;

    const result = await AdminService.listAllUsers(page, limit, { role, status, kycStatus, search });
    res.json({ success: true, ...result });
  }),
);

router.get(
  "/users/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const user = await AdminService.getUserDetail(req.params.id as string);
    res.json({ success: true, data: user });
  }),
);

router.patch(
  "/users/:id/status",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      status: z.enum(["PENDING_VERIFICATION", "ACTIVE", "SUSPENDED", "LOCKED", "CLOSED"]),
      reason: z.string().max(500).optional(),
    });
    const data = schema.parse(req.body);
    const { UserService } = await import("@modules/users/user.service");
    const user = await UserService.updateUserStatus(
      req.params.id as string,
      data.status,
      data.reason,
      req.user!.id,
    );
    res.json({ success: true, data: user });
  }),
);

router.patch(
  "/users/:id/role",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      role: z.enum(["CUSTOMER", "ADMIN", "COMPLIANCE_OFFICER", "FRAUD_ANALYST", "SUPPORT"]),
    });
    const data = schema.parse(req.body);
    const user = await AdminService.updateUserRole(
      req.params.id as string,
      data.role,
      req.user!.id,
    );
    res.json({ success: true, data: user });
  }),
);

router.delete(
  "/users/:id",
  asyncHandler(async (req: Request, res: Response) => {
    await AdminService.deleteUser(req.params.id as string, req.user!.id);
    res.json({ success: true, message: "User deactivated successfully" });
  }),
);

// ============================================================================
// ACCOUNT MANAGEMENT
// ============================================================================

router.post(
  "/accounts/:id/freeze",
  asyncHandler(async (req: Request, res: Response) => {
    const { reason } = z
      .object({ reason: z.string().max(500).optional() })
      .parse(req.body || {});

    const account = await AccountService.toggleFreeze(
      req.params.id as string,
      req.user!.id,
      req.user?.role === "ADMIN"
        ? req.user.role
        : "CUSTOMER",
      reason,
    );

    res.json({
      success: true,
      data: account,
      message: `Account ${account.status === "FROZEN" ? "frozen" : "unfrozen"} successfully`,
    });
  }),
);

// ============================================================================
// TRANSACTION MANAGEMENT
// ============================================================================

router.get(
  "/transactions",
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const status = req.query.status as string | undefined;
    const type = req.query.type as string | undefined;
    const search = req.query.search as string | undefined;
    const dateFrom = req.query.dateFrom ? new Date(req.query.dateFrom as string) : undefined;
    const dateTo = req.query.dateTo ? new Date(req.query.dateTo as string) : undefined;

    const result = await AdminService.listAllTransactions(page, limit, { status, type, search, dateFrom, dateTo });
    res.json({ success: true, ...result });
  }),
);

router.post(
  "/transactions/:id/approve",
  asyncHandler(async (req: Request, res: Response) => {
    const tx = await AdminService.approveTransaction(req.params.id as string, req.user!.id);
    res.json({ success: true, data: tx });
  }),
);

router.post(
  "/transactions/:id/reject",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ reason: z.string().min(1).max(500) });
    const { reason } = schema.parse(req.body);
    const tx = await AdminService.rejectTransaction(req.params.id as string, reason, req.user!.id);
    res.json({ success: true, data: tx });
  }),
);

// ============================================================================
// KYC MANAGEMENT
// ============================================================================

router.get(
  "/kyc",
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const result = await AdminService.getKYCQueue(page, limit);
    res.json({ success: true, ...result });
  }),
);

router.patch(
  "/kyc/:docId/approve",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ notes: z.string().max(1000).optional() });
    const { notes } = schema.parse(req.body || {});
    const doc = await AdminService.approveKYC(req.params.docId as string, req.user!.id, notes);
    res.json({ success: true, data: doc });
  }),
);

router.patch(
  "/kyc/:docId/reject",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ reason: z.string().min(1).max(1000) });
    const { reason } = schema.parse(req.body);
    const doc = await AdminService.rejectKYC(req.params.docId as string, req.user!.id, reason);
    res.json({ success: true, data: doc });
  }),
);

// ============================================================================
// USER IMPERSONATION
// ============================================================================

router.post(
  "/impersonate/:userId",
  asyncHandler(async (req: Request, res: Response) => {
    const result = await AdminService.impersonateUser(req.params.userId as string, req.user!.id);
    res.json({ success: true, data: result });
  }),
);

export default router;
