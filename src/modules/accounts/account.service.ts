// src/modules/accounts/account.service.ts
import { AccountType, AccountStatus, Prisma } from "@prisma/client";
import prisma from "@config/database";
import { logger } from "@utils/logger";
import { APIError } from "@middlewares/errorHandler";
import crypto from "crypto";

export class AccountService {
  /**
   * Generate a unique 10-digit account number
   */
  private static generateAccountNumber(): string {
    const prefix = "789200";
    const suffix = crypto.randomInt(1000, 9999).toString();
    return prefix + suffix;
  }

  /**
   * Create a new bank account
   */
  static async createAccount(
    userId: string,
    data: {
      type: AccountType;
      currency?: string;
      initialDeposit?: number; // in cents
    },
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "USER_NOT_FOUND", "User not found");

    // Validate account limits per type
    const existingAccounts = await prisma.account.count({
      where: { userId, type: data.type, status: { not: "CLOSED" } },
    });

    const limits: Record<string, number> = {
      CHECKING: 3,
      SAVINGS: 5,
      BUSINESS: 2,
      FIXED_DEPOSIT: 10,
      MONEY_MARKET: 2,
    };

    if (existingAccounts >= (limits[data.type] || 5)) {
      throw new APIError(
        400,
        "ACCOUNT_LIMIT_EXCEEDED",
        `Maximum ${limits[data.type]} ${data.type.toLowerCase()} accounts allowed`,
      );
    }

    // Generate unique account number
    let accountNumber: string;
    let isUnique = false;
    do {
      accountNumber = this.generateAccountNumber();
      const existing = await prisma.account.findUnique({
        where: { accountNumber },
      });
      isUnique = !existing;
    } while (!isUnique);

    // Minimum balance requirements
    const minimums: Record<string, number> = {
      CHECKING: 0,
      SAVINGS: 10000, // $100.00
      BUSINESS: 50000, // $500.00
      FIXED_DEPOSIT: 100000, // $1000.00
      MONEY_MARKET: 250000, // $2500.00
    };

    const minBalance = minimums[data.type] || 0;
    const initialDeposit = data.initialDeposit || 0;

    if (initialDeposit < minBalance) {
      throw new APIError(
        400,
        "MINIMUM_DEPOSIT_REQUIRED",
        `Minimum initial deposit for ${data.type} is $${(minBalance / 100).toFixed(2)}`,
      );
    }

    // Interest rates by type
    const rates: Record<string, number> = {
      CHECKING: 0.01,
      SAVINGS: 4.5,
      BUSINESS: 0.5,
      FIXED_DEPOSIT: 5.25,
      MONEY_MARKET: 4.0,
    };

    const account = await prisma.account.create({
      data: {
        userId,
        accountNumber,
        routingNumber: "021000021",
        type: data.type,
        status: "ACTIVE",
        balance: BigInt(initialDeposit),
        availableBalance: BigInt(initialDeposit),
        currency: data.currency || "USD",
        interestRate: rates[data.type] || 0,
      },
    });

    logger.info(
      { accountId: account.id, userId, type: data.type },
      "Account created",
    );

    return {
      ...account,
      balance: Number(account.balance),
      availableBalance: Number(account.availableBalance),
    };
  }

  /**
   * Get a single account by ID with owner check
   */
  static async getAccount(accountId: string, userId: string) {
    const account = await prisma.account.findFirst({
      where: { id: accountId, userId },
      include: {
        _count: {
          select: { sentTransactions: true, receivedTransactions: true },
        },
      },
    });

    if (!account)
      throw new APIError(404, "ACCOUNT_NOT_FOUND", "Account not found");

    return {
      ...account,
      balance: Number(account.balance),
      availableBalance: Number(account.availableBalance),
      totalTransactions:
        account._count.sentTransactions + account._count.receivedTransactions,
    };
  }

  /**
   * Get all accounts for a user
   */
  static async getUserAccounts(
    userId: string,
    filters?: { type?: AccountType; status?: AccountStatus },
  ) {
    const where: Prisma.AccountWhereInput = { userId };
    if (filters?.type) where.type = filters.type;
    if (filters?.status) where.status = filters.status;

    const accounts = await prisma.account.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: { sentTransactions: true, receivedTransactions: true },
        },
      },
    });

    return accounts.map((a: any) => ({
      ...a,
      balance: Number(a.balance),
      availableBalance: Number(a.availableBalance),
      totalTransactions:
        a._count.sentTransactions + a._count.receivedTransactions,
    }));
  }

  /**
   * Update account details (name, status)
   */
  static async updateAccount(
    accountId: string,
    userId: string,
    data: { status?: AccountStatus },
  ) {
    const account = await prisma.account.findFirst({
      where: { id: accountId, userId },
    });
    if (!account)
      throw new APIError(404, "ACCOUNT_NOT_FOUND", "Account not found");

    // Cannot reopen a closed account
    if (account.status === "CLOSED") {
      throw new APIError(
        400,
        "ACCOUNT_CLOSED",
        "Cannot modify a closed account",
      );
    }

    // Cannot close an account with balance
    if (data.status === "CLOSED" && Number(account.balance) > 0) {
      throw new APIError(
        400,
        "BALANCE_NOT_ZERO",
        "Account must have zero balance before closing. Transfer remaining funds first.",
      );
    }

    const updated = await prisma.account.update({
      where: { id: accountId },
      data: {
        ...(data.status && { status: data.status }),
      },
    });

    logger.info({ accountId, userId, changes: data }, "Account updated");

    return {
      ...updated,
      balance: Number(updated.balance),
      availableBalance: Number(updated.availableBalance),
    };
  }

  /**
   * Freeze / Unfreeze an account
   */
  static async toggleFreeze(accountId: string, userId: string) {
    const account = await prisma.account.findFirst({
      where: { id: accountId, userId },
    });
    if (!account)
      throw new APIError(404, "ACCOUNT_NOT_FOUND", "Account not found");
    if (account.status === "CLOSED")
      throw new APIError(
        400,
        "ACCOUNT_CLOSED",
        "Cannot modify a closed account",
      );

    const newStatus: AccountStatus =
      account.status === "FROZEN" ? "ACTIVE" : "FROZEN";
    const updated = await prisma.account.update({
      where: { id: accountId },
      data: { status: newStatus },
    });

    logger.info({ accountId, userId, newStatus }, "Account freeze toggled");

    return {
      ...updated,
      balance: Number(updated.balance),
      availableBalance: Number(updated.availableBalance),
    };
  }

  /**
   * Get account balance summary across all user accounts
   */
  static async getBalanceSummary(userId: string) {
    const accounts = await prisma.account.findMany({
      where: { userId, status: { not: "CLOSED" } },
      select: {
        type: true,
        balance: true,
        availableBalance: true,
        currency: true,
      },
    });

    const totalBalance = accounts.reduce(
      (s: number, a: any) => s + Number(a.balance),
      0,
    );
    const totalAvailable = accounts.reduce(
      (s: number, a: any) => s + Number(a.availableBalance),
      0,
    );

    const byType = accounts.reduce(
      (acc: Record<string, number>, a: any) => {
        if (!acc[a.type]) acc[a.type] = 0;
        acc[a.type] += Number(a.balance);
        return acc;
      },
      {} as Record<string, number>,
    );

    return {
      totalBalance,
      totalAvailable,
      accountCount: accounts.length,
      byType,
    };
  }

  /**
   * Admin: Get all accounts (paginated)
   */
  static async getAllAccounts(
    page: number = 1,
    limit: number = 20,
    filters?: { type?: AccountType; status?: AccountStatus; search?: string },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.AccountWhereInput = {};

    if (filters?.type) where.type = filters.type;
    if (filters?.status) where.status = filters.status;
    if (filters?.search) {
      where.OR = [
        { accountNumber: { contains: filters.search } },
        { user: { email: { contains: filters.search, mode: "insensitive" } } },
      ];
    }

    const [accounts, total] = await Promise.all([
      prisma.account.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          user: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
        },
      }),
      prisma.account.count({ where }),
    ]);

    return {
      data: accounts.map((a: any) => ({
        ...a,
        balance: Number(a.balance),
        availableBalance: Number(a.availableBalance),
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
