import { Router, Request, Response } from "express";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";
import { TransactionService } from "./transaction.service";
import { TransactionType } from "@prisma/client";
import { z } from "zod";
import { UserService } from "@modules/users/user.service";
import { APIError } from "@middlewares/errorHandler";

const router = Router();

const TRANSACTION_TYPE_ALIASES: Record<string, TransactionType> = {
  WIRE: "WIRE_TRANSFER",
  ACH: "WIRE_TRANSFER",
  SWIFT: "WIRE_TRANSFER",
};

export const normalizeTransactionType = (value: string): TransactionType => {
  const normalized = value.toUpperCase();
  return (
    TRANSACTION_TYPE_ALIASES[normalized] || (normalized as TransactionType)
  );
};

export const transferRailSchema = z.enum([
  "INTERNAL",
  "INTERBANK",
  "INTERNATIONAL",
  "CRYPTO",
  "PAYPAL_DEPOSIT",
  "INTERNATIONAL_DEPOSIT",
  "WITHDRAWAL",
]);

export type TransferRail = z.infer<typeof transferRailSchema>;

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const createTransactionSchema = z.object({
  fromAccountId: z.string().min(1),
  toAccountId: z.string().min(1).optional(),
  toBeneficiaryId: z.string().min(1).optional(),
  type: z
    .string()
    .transform(normalizeTransactionType)
    .pipe(z.nativeEnum(TransactionType)),
  amount: z.number().positive().min(0.01),
  description: z.string().min(1).max(500),
  reference: z.string().max(100).optional(),
  railType: transferRailSchema.default("INTERNAL"),
  railMetadata: z.record(z.string(), z.string().max(200)).optional(),
  requiresApproval: z.boolean().optional(),
  pin: z.string().min(4).max(8).optional(),
});

const listTransactionsSchema = z.object({
  accountId: z.string().min(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.string().optional(),
});

const summarySchema = z.object({
  accountId: z.string().min(1),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
});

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

    if (data.type === "WITHDRAWAL") {
      if (!data.pin) {
        throw new APIError(400, "PIN_REQUIRED", "Transaction PIN is required");
      }
      await UserService.verifyTransactionPin(userId, data.pin);
    }

    const transaction = await TransactionService.createTransaction(
      {
        fromAccountId: data.fromAccountId,
        toAccountId: data.toAccountId,
        toBeneficiaryId: data.toBeneficiaryId,
        type: data.type,
        amount: BigInt(Math.round(data.amount * 100)),
        description: `[${data.railType}] ${data.description}`,
        reference: data.reference || JSON.stringify(data.railMetadata || {}),
        railType: data.railType,
        railMetadata: data.railMetadata,
        requiresApproval: data.requiresApproval,
      },
      userId,
    );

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
