// src/modules/admin/admin.routes.ts
import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  TransactionType,
  AccountLifecycleStatus,
  AccountType,
} from "@prisma/client";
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
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      days: z.coerce.number().int().min(7).max(365).optional(),
      recentLimit: z.coerce.number().int().min(1).max(50).optional(),
    });

    const { days, recentLimit } = schema.parse(req.query || {});
    const analytics = await AdminService.getDashboardAnalytics({
      days,
      recentLimit,
    });
    res.json({ success: true, data: analytics });
  }),
);

router.post(
  "/generate-transactions",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      userId: z.string().min(1),
      duration: z.enum(["1m", "6m", "1y", "2y"]),
      accountId: z.string().min(1).optional(),
      force: z.boolean().optional(),
    });

    const payload = schema.parse(req.body || {});
    const result = await AdminService.generateHistoricalTransactions(
      payload,
      req.user!.id,
    );

    res.status(201).json({
      success: true,
      data: result,
      message:
        result.generatedCount > 0
          ? "Historical transactions generated successfully"
          : "No transactions were generated for the selected period",
    });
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

router.post(
  "/users/:id/accounts",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      type: z.nativeEnum(AccountType),
      currency: z.string().trim().length(3).optional(),
      initialDeposit: z.coerce.number().min(0).optional(),
    });

    const payload = schema.parse(req.body || {});
    const account = await AdminService.createUserAccount(
      req.params.id as string,
      req.user!.id,
      payload,
    );

    res.status(201).json({
      success: true,
      data: account,
      message: "Account created successfully",
    });
  }),
);

router.get(
  "/users/:id/statement.csv",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ accountId: z.string().min(1) });
    const { accountId } = schema.parse(req.query || {});

    const csv = await AdminService.getUserStatementCsv(
      req.params.id as string,
      accountId,
      req.user!.id,
    );

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=admin-statement-${accountId}.csv`,
    );
    return res.status(200).send(csv);
  }),
);

router.patch(
  "/users/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      firstName: z.string().min(2).max(50).optional(),
      lastName: z.string().min(2).max(50).optional(),
      email: z.string().email().max(255).optional(),
      phone: z.string().min(10).max(20).optional(),
      dateOfBirth: z.coerce.date().optional(),
      address: z
        .object({
          line1: z.string().min(1).max(200),
          line2: z.string().max(200).optional(),
          city: z.string().min(1).max(100),
          state: z.string().min(1).max(100),
          postalCode: z.string().min(3).max(20),
          country: z.string().min(1).max(100),
        })
        .optional(),
    });
    const data = schema.parse(req.body || {});
    const updated = await AdminService.updateUserDetails(
      req.params.id as string,
      data,
      req.user!.id,
    );
    res.json({ success: true, data: updated });
  }),
);

router.patch(
  "/users/:id/avatar",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ avatarKey: z.string().min(3).max(255) });
    const { avatarKey } = schema.parse(req.body);
    const updated = await AdminService.updateUserAvatar(
      req.params.id as string,
      avatarKey,
      req.user!.id,
    );
    res.json({ success: true, data: updated });
  }),
);

router.patch(
  "/users/:id/account-status",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      accountStatus: z.nativeEnum(AccountLifecycleStatus),
      reason: z.string().max(500).optional(),
    });
    const { accountStatus, reason } = schema.parse(req.body);
    const updated = await AdminService.updateAccountStatus(
      req.params.id as string,
      accountStatus,
      req.user!.id,
      reason,
    );
    res.json({ success: true, data: updated });
  }),
);

router.post(
  "/users/:id/credit",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      accountId: z.string().min(1),
      amount: z.coerce.number().positive(),
      note: z.string().max(500).optional(),
      reference: z.string().max(100).optional(),
      type: z.enum(["CREDIT", "DEPOSIT", "INTEREST", "WIRE_TRANSFER"]).optional(),
    });
    const data = schema.parse(req.body);
    const tx = await AdminService.creditUserAccount(
      req.params.id as string,
      req.user!.id,
      data,
    );
    res.json({ success: true, data: tx });
  }),
);

router.post(
  "/users/:id/debit",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      accountId: z.string().min(1),
      amount: z.coerce.number().positive(),
      note: z.string().max(500).optional(),
      reference: z.string().max(100).optional(),
      allowNegative: z.boolean().optional(),
      type: z.enum(["DEBIT", "WITHDRAWAL", "FEE", "BILL_PAYMENT", "WIRE_TRANSFER"]).optional(),
    });
    const data = schema.parse(req.body);
    const tx = await AdminService.debitUserAccount(
      req.params.id as string,
      req.user!.id,
      data,
    );
    res.json({ success: true, data: tx });
  }),
);

router.post(
  "/users/:id/transactions",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      type: z.nativeEnum(TransactionType),
      amount: z.coerce.number().positive(),
      description: z.string().min(1).max(500),
      reference: z.string().max(100).optional(),
      fromAccountId: z.string().min(1).optional(),
      toAccountId: z.string().min(1).optional(),
      timestamp: z.coerce.date().optional(),
      allowNegative: z.boolean().optional(),
    });
    const data = schema.parse(req.body);
    const tx = await AdminService.createManualTransaction(
      req.params.id as string,
      req.user!.id,
      data,
    );
    res.json({ success: true, data: tx });
  }),
);

router.post(
  "/users/:id/reset-password",
  asyncHandler(async (req: Request, res: Response) => {
    const result = await AdminService.resetUserPassword(
      req.params.id as string,
      req.user!.id,
    );
    res.json({ success: true, data: result });
  }),
);

router.patch(
  "/users/:id/password",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ newPassword: z.string().min(12) });
    const { newPassword } = schema.parse(req.body);
    await AdminService.overrideUserPassword(
      req.params.id as string,
      newPassword,
      req.user!.id,
    );
    res.json({ success: true });
  }),
);

router.post(
  "/users/:id/banking-auth-code",
  asyncHandler(async (req: Request, res: Response) => {
    const result = await AdminService.generateBankingAuthCode(
      req.params.id as string,
      req.user!.id,
    );
    res.json({ success: true, data: result });
  }),
);

router.post(
  "/users/:id/send-email",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      subject: z.string().min(2).max(150),
      message: z.string().min(5).max(2000),
    });
    const { subject, message } = schema.parse(req.body);
    const result = await AdminService.sendUserEmail(
      req.params.id as string,
      subject,
      message,
      req.user!.id,
    );
    res.json({ success: true, data: result });
  }),
);

// ============================================================================
// REQUIRED ADMIN ACTIONS (compatibility paths)
// ============================================================================

router.patch(
  "/user/:id/kyc",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      status: z.enum(["verified", "pending", "rejected"]),
      reason: z.string().max(500).optional(),
    });

    const { status, reason } = schema.parse(req.body || {});
    const data = await AdminService.setUserKYCStatus(
      req.params.id as string,
      status,
      req.user!.id,
      reason,
    );

    res.json({ success: true, data });
  }),
);

router.post(
  "/user/:id/credit",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      accountId: z.string().min(1),
      amount: z.coerce.number().positive(),
      note: z.string().max(500).optional(),
      reference: z.string().max(100).optional(),
      type: z.enum(["CREDIT", "DEPOSIT", "INTEREST", "WIRE_TRANSFER"]).optional(),
    });

    const payload = schema.parse(req.body || {});
    const data = await AdminService.creditUserAccount(
      req.params.id as string,
      req.user!.id,
      payload,
    );

    res.status(201).json({ success: true, data });
  }),
);

router.post(
  "/user/:id/debit",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      accountId: z.string().min(1),
      amount: z.coerce.number().positive(),
      note: z.string().max(500).optional(),
      reference: z.string().max(100).optional(),
      allowNegative: z.boolean().optional(),
      type: z.enum(["DEBIT", "WITHDRAWAL", "FEE", "BILL_PAYMENT", "WIRE_TRANSFER"]).optional(),
    });

    const payload = schema.parse(req.body || {});
    const data = await AdminService.debitUserAccount(
      req.params.id as string,
      req.user!.id,
      payload,
    );

    res.status(201).json({ success: true, data });
  }),
);

router.post(
  "/user/:id/reset-password",
  asyncHandler(async (req: Request, res: Response) => {
    const data = await AdminService.resetUserPassword(
      req.params.id as string,
      req.user!.id,
    );

    res.json({ success: true, data });
  }),
);

router.patch(
  "/user/:id/password",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ newPassword: z.string().min(12) });
    const { newPassword } = schema.parse(req.body || {});

    const data = await AdminService.overrideUserPassword(
      req.params.id as string,
      newPassword,
      req.user!.id,
    );

    res.json({ success: true, data });
  }),
);

router.post(
  "/user/:id/activate-dormant",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ reason: z.string().max(500).optional() });
    const { reason } = schema.parse(req.body || {});

    const data = await AdminService.activateDormantAccount(
      req.params.id as string,
      req.user!.id,
      reason,
    );

    res.json({ success: true, data });
  }),
);

router.post(
  "/user/:id/clear-account",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      accountId: z.string().min(1),
      reason: z.string().min(3).max(500),
    });

    const payload = schema.parse(req.body || {});
    const data = await AdminService.clearUserAccount(
      req.params.id as string,
      req.user!.id,
      payload,
    );

    res.json({ success: true, data });
  }),
);

router.patch(
  "/user/:id/usage-limit",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      dailyLimit: z.coerce.number().positive(),
      monthlyLimit: z.coerce.number().positive(),
      reason: z.string().max(500).optional(),
    });

    const payload = schema.parse(req.body || {});
    const data = await AdminService.setAccountUsageLimit(
      req.params.id as string,
      req.user!.id,
      payload,
    );

    res.json({ success: true, data });
  }),
);

router.post(
  "/user/:id/banking-auth-code",
  asyncHandler(async (req: Request, res: Response) => {
    const data = await AdminService.generateBankingAuthCode(
      req.params.id as string,
      req.user!.id,
    );

    res.status(201).json({ success: true, data });
  }),
);

router.post(
  "/user/:id/send-email",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      subject: z.string().min(2).max(150),
      message: z.string().min(5).max(2000),
    });

    const { subject, message } = schema.parse(req.body || {});
    const data = await AdminService.sendUserEmail(
      req.params.id as string,
      subject,
      message,
      req.user!.id,
    );

    res.json({ success: true, data });
  }),
);

router.patch(
  "/user/:id/block",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ reason: z.string().min(3).max(500) });
    const { reason } = schema.parse(req.body || {});

    const data = await AdminService.blockUser(
      req.params.id as string,
      req.user!.id,
      reason,
    );

    res.json({ success: true, data });
  }),
);

router.patch(
  "/user/:id/unblock",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ reason: z.string().max(500).optional() });
    const { reason } = schema.parse(req.body || {});

    const data = await AdminService.unblockUser(
      req.params.id as string,
      req.user!.id,
      reason,
    );

    res.json({ success: true, data });
  }),
);

router.get(
  "/users/:id/login-activity",
  asyncHandler(async (req: Request, res: Response) => {
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const data = await AdminService.getUserLoginActivity(
      req.params.id as string,
      limit,
    );
    res.json({ success: true, data });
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
    const hardDelete = String(req.query.hard || "false") === "true";
    await AdminService.deleteUser(req.params.id as string, req.user!.id, hardDelete);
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
    const userId = req.query.userId as string | undefined;
    const dateFrom = req.query.dateFrom ? new Date(req.query.dateFrom as string) : undefined;
    const dateTo = req.query.dateTo ? new Date(req.query.dateTo as string) : undefined;

    const result = await AdminService.listAllTransactions(page, limit, {
      status,
      type,
      search,
      userId,
      dateFrom,
      dateTo,
    });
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
