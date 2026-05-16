import { AccountType, AccountStatus, Prisma } from "@prisma/client";
import prisma from "@config/database";
import { logger } from "@utils/logger";
import { APIError } from "@middlewares/errorHandler";
import crypto from "crypto";

type ToggleFreezeRequesterRole = "ADMIN" | "SUPER_ADMIN" | "CUSTOMER";

export class AccountService {
  private static serializeAccount<T extends { balance: bigint; availableBalance: bigint; monthlyFee: bigint }>(
    account: T,
  ) {
    return {
      ...account,
      balance: Number(account.balance),
      availableBalance: Number(account.availableBalance),
      monthlyFee: Number(account.monthlyFee),
    };
  }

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

    // KYC gate: user must have approved KYC to open an account
    if (user.kycStatus !== "APPROVED" && user.role !== "ADMIN") {
      throw new APIError(
        403,
        "KYC_NOT_APPROVED",
        "Your KYC verification must be approved before you can open an account. Please submit your KYC documents first.",
      );
    }

    // Prepare rates and initial deposit
    const rates: Record<AccountType, number> = {
      CHECKING: 0.01,
      SAVINGS: 4.5,
      BUSINESS: 0.5,
      INVESTMENT: 3.5,
      LOAN: 0.0,
    } as const;

    const initialDeposit = Number(data.initialDeposit || 0);
    const accountNumber = this.generateAccountNumber();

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

    return this.serializeAccount(account);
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
      ...this.serializeAccount(account),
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

    try {
      const accounts = await prisma.account.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: {
          _count: {
            select: { sentTransactions: true, receivedTransactions: true },
          },
        },
      });

      logger.debug({ accounts }, "Fetched user accounts raw");

      return accounts.map((a: any) => {
        const totalTx =
          (a._count?.sentTransactions || 0) +
          (a._count?.receivedTransactions || 0);
        return {
          ...this.serializeAccount(a),
          totalTransactions: totalTx,
        };
      });
    } catch (err) {
      logger.error({ err, userId }, "getUserAccounts failed");
      throw err;
    }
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

    return this.serializeAccount(updated);
  }

  /**
   * Freeze / Unfreeze an account
   */
  static async toggleFreeze(
    accountId: string,
    userId: string,
    requesterRole: ToggleFreezeRequesterRole = "ADMIN",
    reason?: string,
  ) {
    const account = await prisma.account.findUnique({
      where: { id: accountId },
    });
    if (!account)
      throw new APIError(404, "ACCOUNT_NOT_FOUND", "Account not found");

    const canManageAnyAccount =
      requesterRole === "ADMIN" || requesterRole === "SUPER_ADMIN";

    if (!canManageAnyAccount && account.userId !== userId) {
      throw new APIError(
        403,
        "ACCOUNT_ACCESS_DENIED",
        "You are not allowed to manage this account",
      );
    }

    if (account.status === "CLOSED")
      throw new APIError(
        400,
        "ACCOUNT_CLOSED",
        "Cannot modify a closed account",
      );

    const newStatus: AccountStatus =
      account.status === "FROZEN" ? "ACTIVE" : "FROZEN";

    // Prevent customers from unfreezing accounts
    if (requesterRole === "CUSTOMER" && newStatus === "ACTIVE") {
      throw new APIError(
        403,
        "UNFREEZE_NOT_ALLOWED",
        "You cannot unfreeze your account. Please contact support.",
      );
    }

    const freezeData =
      newStatus === "FROZEN"
        ? {
            frozenAt: new Date(),
            frozenReason: reason || "Administrative action",
          }
        : {
            frozenAt: null,
            frozenReason: null,
          };

    const updated = await prisma.account.update({
      where: { id: accountId },
      data: {
        status: newStatus,
        ...freezeData,
      },
    });

    logger.info({ accountId, userId, newStatus }, "Account freeze toggled");

    return this.serializeAccount(updated);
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

    return {
      totalBalance,
      totalAvailable,
      count: accounts.length,
      currency: accounts[0]?.currency || "USD",
    };
  }

  static async getAllAccounts(
    page: number,
    limit: number,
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
        ...this.serializeAccount(a),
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
