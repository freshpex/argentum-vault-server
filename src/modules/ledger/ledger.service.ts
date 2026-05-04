// src/modules/ledger/ledger.service.ts
import prisma from "@config/database";
import { Prisma } from "@prisma/client";
import { logger } from "@utils/logger";
import { v4 as uuidv4 } from "uuid";

interface LedgerEntryInput {
  transactionId?: string;
  accountId: string;
  type: "DEBIT" | "CREDIT";
  amount: bigint;
  description: string;
  reference?: string;
  recordedBy?: string;
  allowNegative?: boolean;
}

interface DoubleEntryTransaction {
  transactionId: string;
  fromAccountId: string;
  fromAmount: bigint;
  toAccountId: string;
  toAmount: bigint;
  description: string;
  fee?: bigint;
  allowNegative?: boolean;
}

/**
 * Ledger Service - Double-Entry Accounting
 *
 * Every transaction must:
 * 1. Debit one account
 * 2. Credit another account
 * 3. Maintain ledger integrity (debits = credits)
 * 4. Use database transactions for ACID compliance
 */
export class LedgerService {
  /**
   * Create a double-entry transaction
   * Ensures debits equal credits, maintains account balances
   */
  static async createDoubleEntry(
    transaction: DoubleEntryTransaction,
    tx?: Prisma.TransactionClient,
  ) {
    const transactionId = transaction.transactionId || uuidv4();
    const run = async (client: Prisma.TransactionClient) => {
      // Validate accounts exist
      const [fromAccount, toAccount] = await Promise.all([
        client.account.findUnique({ where: { id: transaction.fromAccountId } }),
        client.account.findUnique({ where: { id: transaction.toAccountId } }),
      ]);

      if (!fromAccount || !toAccount) {
        throw new Error("One or both accounts not found");
      }

      // Get current balances
      const fromLedger = await client.ledgerEntry.findFirst({
        where: { accountId: transaction.fromAccountId },
        orderBy: { createdAt: "desc" },
        select: { balance: true },
      });

      const toLedger = await client.ledgerEntry.findFirst({
        where: { accountId: transaction.toAccountId },
        orderBy: { createdAt: "desc" },
        select: { balance: true },
      });

      const fromBalance = fromLedger?.balance ?? BigInt(0);
      const toBalance = toLedger?.balance ?? BigInt(0);
      const fee = transaction.fee || BigInt(0);
      const totalDebit = transaction.fromAmount + fee;

      // Check sufficient funds
      if (!transaction.allowNegative && fromBalance < totalDebit) {
        throw new Error("Insufficient funds");
      }

      // Calculate new balances
      const fromNewBalance = fromBalance - totalDebit;
      const toNewBalance = toBalance + transaction.toAmount;

      // Create ledger entries
      const [debitEntry, creditEntry] = await Promise.all([
        // Debit from-account
        client.ledgerEntry.create({
          data: {
            ledgerId: `${transactionId}-DEBIT`,
            transactionId: transactionId,
            accountId: transaction.fromAccountId,
            type: "DEBIT",
            amount: totalDebit,
            balance: fromNewBalance,
            description: transaction.description,
          },
        }),
        // Credit to-account
        client.ledgerEntry.create({
          data: {
            ledgerId: `${transactionId}-CREDIT`,
            transactionId: transactionId,
            accountId: transaction.toAccountId,
            type: "CREDIT",
            amount: transaction.toAmount,
            balance: toNewBalance,
            description: transaction.description,
          },
        }),
      ]);

      // Update account balances
      await Promise.all([
        client.account.update({
          where: { id: transaction.fromAccountId },
          data: { balance: fromNewBalance, availableBalance: fromNewBalance },
        }),
        client.account.update({
          where: { id: transaction.toAccountId },
          data: { balance: toNewBalance, availableBalance: toNewBalance },
        }),
      ]);

      logger.info(
        {
          transactionId,
          from: transaction.fromAccountId,
          to: transaction.toAccountId,
          amount: transaction.fromAmount.toString(),
          fee: fee.toString(),
        },
        "Double-entry transaction created",
      );

      return {
        transactionId,
        debitEntry,
        creditEntry,
        fromNewBalance,
        toNewBalance,
      };
    };

    try {
      if (tx) {
        return await run(tx);
      }
      return await prisma.$transaction(async (innerTx) => run(innerTx));
    } catch (error) {
      logger.error(error, "Failed to create double-entry transaction");
      throw error;
    }
  }

  /**
   * Create single ledger entry (internal operations)
   */
  static async createEntry(
    input: LedgerEntryInput,
    tx?: Prisma.TransactionClient,
  ) {
    const run = async (client: Prisma.TransactionClient) => {
      const account = await client.account.findUnique({
        where: { id: input.accountId },
        select: { balance: true },
      });

      if (!account) throw new Error("Account not found");

      // Calculate new balance
      const newBalance =
        input.type === "DEBIT"
          ? account.balance - input.amount
          : account.balance + input.amount;

      if (input.type === "DEBIT" && newBalance < 0n && !input.allowNegative) {
        throw new Error("Insufficient funds");
      }

      const entry = await client.ledgerEntry.create({
        data: {
          ledgerId: uuidv4(),
          transactionId: input.transactionId,
          accountId: input.accountId,
          type: input.type,
          amount: input.amount,
          balance: newBalance,
          description: input.description,
          reference: input.reference,
          recordedBy: input.recordedBy,
        },
      });

      // Update account balance
      await client.account.update({
        where: { id: input.accountId },
        data: { balance: newBalance, availableBalance: newBalance },
      });

      return entry;
    };

    try {
      if (tx) {
        return await run(tx);
      }
      return await prisma.$transaction(async (innerTx) => run(innerTx));
    } catch (error) {
      logger.error(error, "Failed to create ledger entry");
      throw error;
    }
  }

  /**
   * Reverse a transaction (for corrections/cancellations)
   */
  static async reverseTransaction(transactionId: string, reason: string) {
    try {
      return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // Find original entries
        const entries = await tx.ledgerEntry.findMany({
          where: { transactionId },
        });

        if (entries.length === 0) {
          throw new Error("Transaction not found");
        }

        // Create reversal entries
        const reversalId = uuidv4();
        for (const entry of entries) {
          const reversalType = entry.type === "DEBIT" ? "CREDIT" : "DEBIT";
          const currentBalance =
            (
              await tx.ledgerEntry.findFirst({
                where: { accountId: entry.accountId },
                orderBy: { createdAt: "desc" },
                select: { balance: true },
              })
            )?.balance ?? BigInt(0);

          const newBalance =
            reversalType === "DEBIT"
              ? currentBalance - entry.amount
              : currentBalance + entry.amount;

          await tx.ledgerEntry.create({
            data: {
              ledgerId: `${reversalId}-REVERSAL`,
              transactionId: transactionId,
              accountId: entry.accountId,
              type: reversalType,
              amount: entry.amount,
              balance: newBalance,
              description: `Reversal: ${reason}`,
              recordedBy: "SYSTEM",
              isReversed: true,
              reversalId: reversalId,
            },
          });

          // Update account balance
          await tx.account.update({
            where: { id: entry.accountId },
            data: { balance: newBalance },
          });
        }

        logger.info({ transactionId, reason }, "Transaction reversed");
        return { reversalId, entriesReversed: entries.length };
      });
    } catch (error) {
      logger.error(error, "Failed to reverse transaction");
      throw error;
    }
  }

  /**
   * Get account transaction history
   */
  static async getAccountHistory(
    accountId: string,
    limit: number = 50,
    offset: number = 0,
  ) {
    try {
      return await prisma.ledgerEntry.findMany({
        where: { accountId },
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit,
      });
    } catch (error) {
      logger.error(error, "Failed to fetch account history");
      throw error;
    }
  }

  /**
   * Validate ledger integrity (debits = credits)
   */
  static async validateIntegrity(transactionId: string): Promise<boolean> {
    try {
      const entries = await prisma.ledgerEntry.findMany({
        where: { transactionId },
      });

      const debits = entries
        .filter((e: { type: string }) => e.type === "DEBIT")
        .reduce(
          (sum: bigint, e: { amount: bigint }) => sum + e.amount,
          BigInt(0),
        );

      const credits = entries
        .filter((e: { type: string }) => e.type === "CREDIT")
        .reduce(
          (sum: bigint, e: { amount: bigint }) => sum + e.amount,
          BigInt(0),
        );

      const isValid = debits === credits;

      if (!isValid) {
        logger.error(
          {
            transactionId,
            debits: debits.toString(),
            credits: credits.toString(),
          },
          "Ledger integrity violation",
        );
      }

      return isValid;
    } catch (error) {
      logger.error(error, "Failed to validate ledger");
      return false;
    }
  }
}
