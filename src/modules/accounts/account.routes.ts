// src/modules/accounts/account.routes.ts
import { Router, Request, Response } from "express";
import { z } from "zod";
import { AccountService } from "./account.service";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";
import { AccountType, AccountStatus } from "@prisma/client";

const router = Router();

// All routes require authentication
router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);

/**
 * POST /api/accounts
 * Create a new account
 */
router.post(
  "/",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      type: z.nativeEnum(AccountType),
      currency: z.string().length(3).optional(),
      initialDeposit: z.number().min(0).optional(),
    });

    const data = schema.parse(req.body);
    const account = await AccountService.createAccount(req.user!.id, data);

    res.status(201).json({
      success: true,
      data: account,
      message: "Account created successfully",
    });
  }),
);

/**
 * GET /api/accounts
 * Get all user accounts
 */
router.get(
  "/",
  asyncHandler(async (req: Request, res: Response) => {
    const type = req.query.type as AccountType | undefined;
    const status = req.query.status as AccountStatus | undefined;

    const accounts = await AccountService.getUserAccounts(req.user!.id, {
      type,
      status,
    });

    res.json({ success: true, data: accounts });
  }),
);

/**
 * GET /api/accounts/summary
 * Get balance summary
 */
router.get(
  "/summary",
  asyncHandler(async (req: Request, res: Response) => {
    const summary = await AccountService.getBalanceSummary(req.user!.id);
    res.json({ success: true, data: summary });
  }),
);

/**
 * GET /api/accounts/:id
 * Get single account details
 */
router.get(
  "/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const account = await AccountService.getAccount(
      req.params.id as string,
      req.user!.id,
    );
    res.json({ success: true, data: account });
  }),
);

/**
 * PATCH /api/accounts/:id
 * Update account (name, status)
 */
router.patch(
  "/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      status: z.nativeEnum(AccountStatus).optional(),
    });

    const data = schema.parse(req.body);
    const account = await AccountService.updateAccount(
      req.params.id as string,
      req.user!.id,
      data,
    );

    res.json({ success: true, data: account });
  }),
);

/**
 * POST /api/accounts/:id/freeze
 * Toggle account freeze
 */
router.post(
  "/:id/freeze",
  AuthMiddleware.requireRole("ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const account = await AccountService.toggleFreeze(
      req.params.id as string,
      req.user!.id,
      req.user?.role === "ADMIN" ? "ADMIN" : undefined,
    );
    res.json({
      success: true,
      data: account,
      message: `Account ${account.status === "FROZEN" ? "frozen" : "unfrozen"} successfully`,
    });
  }),
);

/**
 * GET /api/accounts/admin/all
 * Admin: list all accounts (paginated)
 */
router.get(
  "/admin/all",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const type = req.query.type as AccountType | undefined;
    const status = req.query.status as AccountStatus | undefined;
    const search = req.query.search as string | undefined;

    const result = await AccountService.getAllAccounts(page, limit, {
      type,
      status,
      search,
    });
    res.json({ success: true, ...result });
  }),
);

export default router;
