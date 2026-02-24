// src/modules/transactions/transaction.routes.ts
import { Router, Request, Response } from "express";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";
import { TransactionService } from "./transaction.service";
import { z } from "zod";

const router = Router();

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const createTransactionSchema = z.object({
  fromAccountId: z.string().uuid(),
  toAccountId: z.string().uuid().optional(),
  toBeneficiaryId: z.string().uuid().optional(),
  type: z.enum(["TRANSFER", "DEBIT", "CREDIT", "WIRE", "ACH", "SWIFT"]),
  amount: z.number().positive().min(0.01),
  description: z.string().min(1).max(500),
  reference: z.string().max(100).optional(),
  requiresApproval: z.boolean().optional(),
});

const listTransactionsSchema = z.object({
  accountId: z.string().uuid(),
  limit: z.coerce.number().int().positive().max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.string().optional(),
});

const summarySchema = z.object({
  accountId: z.string().uuid(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
});

// ============================================================================
// CUSTOMER ROUTES
// ============================================================================

/**
 * POST / — Create a new transaction
 */
router.post(
  "/",
  AuthMiddleware.verify,
  AuthMiddleware.verifyAndLoadUser,
  asyncHandler(async (req: Request, res: Response) => {
    const data = createTransactionSchema.parse(req.body);
    const userId = (req as any).user.id;

    const transaction = await TransactionService.createTransaction(
      {
        fromAccountId: data.fromAccountId,
        toAccountId: data.toAccountId,
        toBeneficiaryId: data.toBeneficiaryId,
        type: data.type,
        amount: BigInt(Math.round(data.amount * 100)), // Convert dollars to cents
        description: data.description,
        reference: data.reference,
        requiresApproval: data.requiresApproval,
      },
      userId,
    );

    // Auto-process if no approval required
    if (!data.requiresApproval && transaction.transactionId) {
      const processed = await TransactionService.processTransaction(
        transaction.transactionId,
      );
      return res.status(201).json({
        success: true,
        data: {
          ...processed,
          amount: Number(processed.amount),
          fee: Number(processed.fee),
        },
      });
    }

    return res.status(201).json({
      success: true,
      data: {
        ...transaction,
        amount: Number(transaction.amount),
        fee: Number(transaction.fee),
      },
    });
  }),
);

/**
 * GET / — List transactions for an account
 */
router.get(
  "/",
  AuthMiddleware.verify,
  AuthMiddleware.verifyAndLoadUser,
  asyncHandler(async (req: Request, res: Response) => {
    const { accountId, limit, offset, status } = listTransactionsSchema.parse(
      req.query,
    );

    const transactions = await TransactionService.getAccountTransactions(
      accountId,
      limit,
      offset,
      status,
    );

    res.json({
      success: true,
      data: transactions.map((tx: any) => ({
        ...tx,
        amount: Number(tx.amount),
        fee: Number(tx.fee),
      })),
    });
  }),
);

/**
 * GET /summary — Get transaction summary for date range
 */
router.get(
  "/summary",
  AuthMiddleware.verify,
  AuthMiddleware.verifyAndLoadUser,
  asyncHandler(async (req: Request, res: Response) => {
    const { accountId, startDate, endDate } = summarySchema.parse(req.query);

    const summary = await TransactionService.getTransactionSummary(
      accountId,
      startDate,
      endDate,
    );

    res.json({ success: true, data: summary });
  }),
);

/**
 * GET /:id — Get a specific transaction
 */
router.get(
  "/:id",
  AuthMiddleware.verify,
  AuthMiddleware.verifyAndLoadUser,
  asyncHandler(async (req: Request, res: Response) => {
    const transactionId = req.params.id as string;
    const transaction = await TransactionService.getTransaction(transactionId);

    if (!transaction) {
      return res.status(404).json({
        success: false,
        error: "Transaction not found",
      });
    }

    return res.json({
      success: true,
      data: {
        ...transaction,
        amount: Number(transaction.amount),
        fee: Number(transaction.fee),
      },
    });
  }),
);

// ============================================================================
// ADMIN ROUTES
// ============================================================================

/**
 * POST /:id/process — Process a pending transaction (admin)
 */
router.post(
  "/:id/process",
  AuthMiddleware.verify,
  AuthMiddleware.verifyAndLoadUser,
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const adminId = (req as any).user.id;
    const transactionId = req.params.id as string;
    const processed = await TransactionService.processTransaction(
      transactionId,
      adminId,
    );

    res.json({
      success: true,
      data: {
        ...processed,
        amount: Number(processed.amount),
        fee: Number(processed.fee),
      },
    });
  }),
);

/**
 * POST /:id/reject — Reject a pending transaction (admin)
 */
router.post(
  "/:id/reject",
  AuthMiddleware.verify,
  AuthMiddleware.verifyAndLoadUser,
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const { reason } = z.object({ reason: z.string().min(1) }).parse(req.body);
    const adminId = (req as any).user.id;
    const transactionId = req.params.id as string;

    const rejected = await TransactionService.rejectTransaction(
      transactionId,
      reason,
      adminId,
    );

    res.json({
      success: true,
      data: {
        ...rejected,
        amount: Number(rejected.amount),
        fee: Number(rejected.fee),
      },
    });
  }),
);

export default router;
