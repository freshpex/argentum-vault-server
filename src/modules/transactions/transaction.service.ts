// src/modules/transactions/transaction.service.ts
import prisma from "@config/database";
import { Prisma, TransactionType, TransactionStatus } from "@prisma/client";
import { LedgerService } from "@modules/ledger/ledger.service";
import { FraudService } from "@modules/fraud/fraud.service";
import { logger } from "@utils/logger";
import { APIError } from "@middlewares/errorHandler";
import { v4 as uuidv4 } from "uuid";

export interface CreateTransactionRequest {
  fromAccountId: string;
  toAccountId?: string;
  toBeneficiaryId?: string;
  type: string;
  amount: bigint;
  description: string;
  reference?: string;
  railType?:
    | "INTERNAL"
    | "INTERBANK"
    | "INTERNATIONAL"
    | "CRYPTO"
    | "PAYPAL_DEPOSIT"
    | "INTERNATIONAL_DEPOSIT"
    | "WITHDRAWAL";
  railMetadata?: Record<string, string>;
  requiresApproval?: boolean;
}

/**
 * Transaction Service
 * Handles transaction creation, processing, and status updates
 * Integrates with ledger service for double-entry accounting
 */
export class TransactionService {
  /**
   * Create a new transaction
   */
  static async createTransaction(
    request: CreateTransactionRequest,
    userId: string,
  ) {
    const transactionId = `TXN-${Date.now()}-${uuidv4().slice(0, 8)}`;

    try {
      return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // Validate from account
        const fromAccount = await tx.account.findUnique({
          where: { id: request.fromAccountId },
        });

        if (!fromAccount) {
          throw new APIError(404, "ACCOUNT_NOT_FOUND", "From account not found");
        }

        if (fromAccount.userId !== userId) {
          throw new APIError(
            403,
            "ACCOUNT_ACCESS_DENIED",
            "You are not allowed to initiate transfers from this account",
          );
        }

            const user = await tx.user.findUnique({
              where: { id: userId },
            });

            if (!user) {
              throw new APIError(404, "USER_NOT_FOUND", "User not found");
            }

            if ((user as any).isBlocked) {
              throw new APIError(
                403,
                "ACCOUNT_BLOCKED",
                "Your account has been blocked. Contact support.",
              );
            }

        if (fromAccount.status === "FROZEN") {
          throw new APIError(
            403,
            "ACCOUNT_FROZEN",
            "ACCOUNT FROZEN, YOU ARE UNABLE TO MAKE TRANSFER, CONTACT THE CUSTOMER CARE IN THE LIVE CHAT.",
          );
        }

        // Validate to account
        let toAccount;
        if (request.toAccountId) {
          toAccount = await tx.account.findUnique({
            where: { id: request.toAccountId },
          });

          if (!toAccount) {
            throw new APIError(404, "ACCOUNT_NOT_FOUND", "To account not found");
          }
        }

        // Validate beneficiary
        if (request.toBeneficiaryId) {
          const beneficiary = await tx.beneficiary.findUnique({
            where: { id: request.toBeneficiaryId },
          });

          if (!beneficiary) {
            throw new APIError(404, "BENEFICIARY_NOT_FOUND", "Beneficiary not found");
          }
        }

        const fraud = await FraudService.analyzeTransaction({
          userId,
          accountId: request.fromAccountId,
          transactionId,
          amount: Number(request.amount),
          type: request.type,
        });

        if (fraud.action === "BLOCK") {
          throw new APIError(
            403,
            "TRANSACTION_BLOCKED_BY_FRAUD",
            "Transaction blocked by fraud detection",
          );
        }

        // Calculate fee by rail
        let fee = BigInt(0);
        if (request.railType === "CRYPTO") {
          fee = (request.amount * BigInt(120)) / BigInt(10000); // 1.2%
        } else if (
          request.railType === "INTERNATIONAL" ||
          request.railType === "INTERNATIONAL_DEPOSIT"
        ) {
          fee = (request.amount * BigInt(75)) / BigInt(10000); // 0.75%
        } else if (request.railType === "INTERBANK") {
          fee = BigInt(250); // $2.50
        } else if (request.type === "WIRE_TRANSFER") {
          fee = (request.amount * BigInt(50)) / BigInt(10000); // default 0.5%
        }

            const outgoingAmount = request.amount + fee;
            const now = new Date();
            const dayStart = new Date(now);
            dayStart.setUTCHours(0, 0, 0, 0);
            const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

            const [dailySpentAggregate, monthlySpentAggregate] = await Promise.all([
              tx.transaction.aggregate({
                where: {
                  status: { in: ["PROCESSING", "COMPLETED", "APPROVED_FOR_PROCESSING"] },
                  fromAccount: { is: { userId } },
                  createdAt: { gte: dayStart },
                },
                _sum: { amount: true, fee: true },
              }),
              tx.transaction.aggregate({
                where: {
                  status: { in: ["PROCESSING", "COMPLETED", "APPROVED_FOR_PROCESSING"] },
                  fromAccount: { is: { userId } },
                  createdAt: { gte: monthStart },
                },
                _sum: { amount: true, fee: true },
              }),
            ]);

            const dailySpent =
              (dailySpentAggregate._sum.amount ?? 0n) +
              (dailySpentAggregate._sum.fee ?? 0n);
            const monthlySpent =
              (monthlySpentAggregate._sum.amount ?? 0n) +
              (monthlySpentAggregate._sum.fee ?? 0n);

            const dailyLimit = BigInt((user as any).dailyTransactionLimit ?? 100000000);
            const monthlyLimit = BigInt((user as any).monthlyTransactionLimit ?? 500000000);

            if (dailySpent + outgoingAmount > dailyLimit) {
              throw new APIError(
                400,
                "DAILY_LIMIT_EXCEEDED",
                "Daily transaction limit exceeded",
              );
            }

            if (monthlySpent + outgoingAmount > monthlyLimit) {
              throw new APIError(
                400,
                "MONTHLY_LIMIT_EXCEEDED",
                "Monthly transaction limit exceeded",
              );
            }

        // Create transaction record
        const transaction = await tx.transaction.create({
          data: {
            transactionId,
            fromAccountId: request.fromAccountId,
            toAccountId: request.toAccountId || null,
            beneficiaryId: request.toBeneficiaryId || null,
            type: request.type as TransactionType,
            status:
              request.requiresApproval || fraud.action === "REVIEW"
                ? "PENDING"
                : "PROCESSING",
            amount: request.amount,
            fee,
            description: request.description,
            reference: request.reference,
            createdBy: userId,
            currency: fromAccount.currency,
          },
        });

        logger.info(
          {
            transactionId,
            amount: request.amount.toString(),
            type: request.type,
          },
          "Transaction created",
        );

        return transaction;
      });
    } catch (error) {
      logger.error(error, "Failed to create transaction");
      throw error;
    }
  }

  /**
   * Process transaction (move funds and create ledger entries)
   */
  static async processTransaction(transactionId: string, approvedBy?: string) {
    try {
      return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // Fetch transaction
        const transaction = await tx.transaction.findUnique({
          where: { transactionId },
        });

        if (!transaction) {
          throw new Error("Transaction not found");
        }

        if (transaction.status === "COMPLETED") {
          throw new Error("Transaction already completed");
        }

        if (transaction.fromAccountId) {
          const fromAccount = await tx.account.findUnique({
            where: { id: transaction.fromAccountId },
            select: { status: true },
          });

          if (fromAccount?.status === "FROZEN") {
            throw new APIError(
              403,
              "ACCOUNT_FROZEN",
              "ACCOUNT FROZEN, YOU ARE UNABLE TO MAKE TRANSFER, CONTACT THE CUSTOMER CARE IN THE LIVE CHAT.",
            );
          }
        }

        // For external transfers, just update status (real processing would be async)
        if (transaction.type === "WIRE_TRANSFER") {
          return await tx.transaction.update({
            where: { transactionId },
            data: {
              status: "APPROVED_FOR_PROCESSING",
              approvedAt: new Date(),
              approvedBy: approvedBy,
            },
          });
        }

        // Check if ledger entries already exist for this transaction
        // (Admin transactions create ledger entries immediately, so we skip re-creating them)
        const existingLedgerEntries = await tx.ledgerEntry.findMany({
          where: { transactionId },
          take: 1,
        });

        const ledgerEntriesExist = existingLedgerEntries.length > 0;

        // For internal transfers, create ledger entries immediately (if not already created)
        if (!ledgerEntriesExist) {
          if (transaction.toAccountId && transaction.fromAccountId) {
            await LedgerService.createDoubleEntry({
              transactionId,
              fromAccountId: transaction.fromAccountId,
              fromAmount: transaction.amount,
              toAccountId: transaction.toAccountId,
              toAmount: transaction.amount,
              description: transaction.description,
              fee: transaction.fee,
            });
          } else if (transaction.fromAccountId && !transaction.toAccountId) {
            // Debit-only transactions (withdrawals, fees)
            await LedgerService.createEntry({
              transactionId,
              accountId: transaction.fromAccountId,
              type: "DEBIT",
              amount: transaction.amount + (transaction.fee || 0n),
              description: transaction.description,
              reference: transaction.reference || undefined,
              recordedBy: approvedBy || "SYSTEM",
            });
          } else if (!transaction.fromAccountId && transaction.toAccountId) {
            // Credit-only transactions (deposits)
            await LedgerService.createEntry({
              transactionId,
              accountId: transaction.toAccountId,
              type: "CREDIT",
              amount: transaction.amount,
              description: transaction.description,
              reference: transaction.reference || undefined,
              recordedBy: approvedBy || "SYSTEM",
            });
          }
        }

        // Update transaction status
        return await tx.transaction.update({
          where: { transactionId },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            approvedAt: new Date(),
            approvedBy: approvedBy || "SYSTEM",
          },
        });
      });
    } catch (error) {
      logger.error(error, "Failed to process transaction");

      // Update transaction to failed
      await prisma.transaction.update({
        where: { transactionId },
        data: {
          status: "FAILED",
          failureReason: (error as Error).message,
        },
      });

      throw error;
    }
  }

  /**
   * Get transaction by ID
   */
  static async getTransaction(transactionId: string) {
    try {
      return await prisma.transaction.findUnique({
        where: { transactionId },
        include: {
          fromAccount: {
            select: {
              id: true,
              accountNumber: true,
              currency: true,
              type: true,
            },
          },
          toAccount: {
            select: {
              id: true,
              accountNumber: true,
              currency: true,
              type: true,
            },
          },
          ledgerEntries: true,
        },
      });
    } catch (error) {
      logger.error(error, "Failed to fetch transaction");
      throw error;
    }
  }

  /**
   * Get account transactions
   */
  static async getAccountTransactions(
    accountId: string,
    limit: number = 50,
    offset: number = 0,
    status?: string,
  ) {
    try {
      const where: Prisma.TransactionWhereInput = {
        OR: [{ fromAccountId: accountId }, { toAccountId: accountId }],
        ...(status && { status: status as TransactionStatus }),
      };

      return await prisma.transaction.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit,
        include: {
          fromAccount: { select: { accountNumber: true } },
          toAccount: { select: { accountNumber: true } },
        },
      });
    } catch (error) {
      logger.error(error, "Failed to fetch transactions");
      throw error;
    }
  }

  /**
   * Reject transaction
   */
  static async rejectTransaction(
    transactionId: string,
    reason: string,
    rejectedBy: string,
  ) {
    try {
      return await prisma.transaction.update({
        where: { transactionId },
        data: {
          status: "FAILED",
          failureReason: reason,
          approvedBy: rejectedBy,
        },
      });
    } catch (error) {
      logger.error(error, "Failed to reject transaction");
      throw error;
    }
  }

  /**
   * Calculate transaction summary for audit
   */
  static async getTransactionSummary(
    accountId: string,
    startDate: Date,
    endDate: Date,
  ) {
    try {
      const transactions = await prisma.transaction.findMany({
        where: {
          OR: [{ fromAccountId: accountId }, { toAccountId: accountId }],
          createdAt: {
            gte: startDate,
            lte: endDate,
          },
          status: "COMPLETED",
        },
      });

      const totalDebits = transactions
        .filter(
          (t: { fromAccountId: string | null }) =>
            t.fromAccountId === accountId,
        )
        .reduce(
          (sum: bigint, t: { amount: bigint }) => sum + t.amount,
          BigInt(0),
        );

      const totalCredits = transactions
        .filter(
          (t: { toAccountId: string | null }) => t.toAccountId === accountId,
        )
        .reduce(
          (sum: bigint, t: { amount: bigint }) => sum + t.amount,
          BigInt(0),
        );

      const totalFees = transactions
        .filter(
          (t: { fromAccountId: string | null }) =>
            t.fromAccountId === accountId,
        )
        .reduce((sum: bigint, t: { fee: bigint }) => sum + t.fee, BigInt(0));

      return {
        transactionCount: transactions.length,
        totalDebits: totalDebits.toString(),
        totalCredits: totalCredits.toString(),
        totalFees: totalFees.toString(),
        netAmount: (totalCredits - totalDebits).toString(),
      };
    } catch (error) {
      logger.error(error, "Failed to calculate transaction summary");
      throw error;
    }
  }
}
