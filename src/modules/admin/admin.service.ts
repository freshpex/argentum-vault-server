// src/modules/admin/admin.service.ts
import prisma from "@config/database";
import {
  Prisma,
  AccountType,
  UserStatus,
  KYCStatus,
  TransactionStatus,
  TransactionType,
  AccountLifecycleStatus,
} from "@prisma/client";
import { JWTService } from "@utils/jwt";
import { logger } from "@utils/logger";
import { APIError } from "@middlewares/errorHandler";
import { PasswordService } from "@utils/password";
import { LedgerService } from "@modules/ledger/ledger.service";
import { EmailService } from "@services/email.service";
import { AutoApprovalService } from "@utils/autoApproval";
import crypto from "crypto";

type AnalyticsOptions = {
  days?: number;
  recentLimit?: number;
};

// Transaction timeouts (ms) for long-running admin operations
const TX_TIMEOUT = {
  GENERATE_TRANSACTIONS: { timeout: 120_000, maxWait: 30_000 },
  CLEAR_ACCOUNT: { timeout: 30_000, maxWait: 10_000 },
} as const;

type HistoryDuration = "1m" | "6m" | "1y" | "2y";

type GenerateHistoricalTransactionsInput = {
  userId: string;
  duration: HistoryDuration;
  accountId?: string;
  force?: boolean;
};

type HistoricalTransactionEvent = {
  at: Date;
  amountCents: number;
  type: TransactionType;
  direction: "DEBIT" | "CREDIT";
  description: string;
  reference: string;
};

export class AdminService {
  private static readonly DEFAULT_ACCOUNT_RATES: Record<AccountType, number> = {
    CHECKING: 0.01,
    SAVINGS: 4.5,
    BUSINESS: 0.5,
    INVESTMENT: 3.5,
    LOAN: 0,
  };

  private static toSafeNumber(value: bigint | number | null | undefined): number {
    if (value == null) return 0;
    if (typeof value === "bigint") return Number(value);
    return value;
  }

  private static sanitizeUser(user: Record<string, any>) {
    return {
      ...user,
      dailyTransactionLimit: AdminService.toSafeNumber(
        (user as any).dailyTransactionLimit,
      ),
      monthlyTransactionLimit: AdminService.toSafeNumber(
        (user as any).monthlyTransactionLimit,
      ),
      passwordHash: undefined,
      mfaSecret: undefined,
      mfaBackupCodes: undefined,
      transactionPinHash: undefined,
      bankingAuthCodeHash: undefined,
    };
  }

  private static addMinutes(base: Date, minutes: number): Date {
    return new Date(base.getTime() + minutes * 60 * 1000);
  }

  private static addDays(base: Date, days: number): Date {
    return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  }

  private static deriveStartDate(duration: HistoryDuration, endDate: Date): Date {
    const start = new Date(endDate);
    if (duration === "1m") {
      start.setMonth(start.getMonth() - 1);
    } else if (duration === "6m") {
      start.setMonth(start.getMonth() - 6);
    } else if (duration === "1y") {
      start.setFullYear(start.getFullYear() - 1);
    } else {
      start.setFullYear(start.getFullYear() - 2);
    }
    return start;
  }

  private static normalizeDurationMonths(duration: HistoryDuration): number {
    if (duration === "1m") return 1;
    if (duration === "6m") return 6;
    if (duration === "1y") return 12;
    return 24;
  }

  private static getStableSeed(value: string): number {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  private static createSeededRng(seed: string) {
    let state = AdminService.getStableSeed(seed) || 1;

    return () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
  }

  private static randomAmountCents(
    rng: () => number,
    minCents: number,
    maxCents: number,
  ): number {
    return Math.max(
      minCents,
      Math.round(minCents + (maxCents - minCents) * rng()),
    );
  }

  private static choose<T>(
    rng: () => number,
    entries: ReadonlyArray<{ weight: number; value: T }>,
  ): T {
    const totalWeight = entries.reduce((sum, item) => sum + item.weight, 0);
    const target = rng() * totalWeight;
    let cursor = 0;

    for (const item of entries) {
      cursor += item.weight;
      if (target <= cursor) return item.value;
    }

    return entries[entries.length - 1]!.value;
  }

  private static formatCsvMoney(cents: bigint): string {
    return (Number(cents) / 100).toFixed(2);
  }

  private static async generateUniqueAccountNumber(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const accountNumber = `789200${crypto.randomInt(1000, 9999)}`;
      const existing = await tx.account.findUnique({
        where: { accountNumber },
        select: { id: true },
      });
      if (!existing) return accountNumber;
    }

    throw new APIError(
      500,
      "ACCOUNT_NUMBER_GENERATION_FAILED",
      "Unable to allocate a unique account number",
    );
  }

  private static createHistoryTransactionId(): string {
    return `HIST-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  }

  private static async createAuditLog(
    tx: Prisma.TransactionClient,
    input: {
      adminId: string;
      action: Prisma.AuditLogUncheckedCreateInput["action"];
      resourceType: string;
      resourceId: string;
      changes?: Record<string, unknown>;
      result?: string;
      errorMessage?: string;
    },
  ) {
    await tx.auditLog.create({
      data: {
        userId: input.adminId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        changes: input.changes ? JSON.stringify(input.changes) : undefined,
        result: input.result ?? "SUCCESS",
        ipAddress: "",
        errorMessage: input.errorMessage,
      },
    });
  }

  private static buildHistoryEvents(params: {
    startDate: Date;
    endDate: Date;
    duration: HistoryDuration;
    userId: string;
    accountId: string;
  }): HistoricalTransactionEvent[] {
    const { startDate, endDate, duration, userId, accountId } = params;
    const rng = AdminService.createSeededRng(
      `${userId}:${accountId}:${duration}:${startDate.toISOString()}`,
    );

    const employers = [
      "Northstar Logistics",
      "Helios Manufacturing",
      "Beacon Retail Group",
      "Stonebridge Medical",
      "Summit Data Systems",
    ];
    const rentVendors = [
      "Lakeside Property Management",
      "Maple Court Rentals",
      "Harborline Apartments",
    ];
    const utilityVendors = [
      "Metro Electric",
      "City Water Utility",
      "FiberNet Broadband",
      "National Mobile",
    ];
    const merchantNames = [
      "Fresh Market",
      "Corner Grocery",
      "Urban Fuel",
      "Riverfront Deli",
      "Oak Pharmacy",
      "Transit Authority",
      "Blue Peak Cafe",
      "Home Essentials",
      "Office Supply Hub",
      "Daily Produce Co",
    ];

    const months = AdminService.normalizeDurationMonths(duration);
    const baseIncomeCents = Math.round(
      260000 + months * 1200 + rng() * 260000,
    );

    const events: HistoricalTransactionEvent[] = [];
    const scheduledDays = new Set<string>();

    for (
      let cursor = new Date(startDate);
      cursor <= endDate;
      cursor = AdminService.addDays(cursor, 1)
    ) {
      const day = new Date(cursor);
      const weekday = day.getUTCDay();
      const dayOfMonth = day.getUTCDate();

      const isoDay = day.toISOString().slice(0, 10);
      const addEvent = (
        payload: Omit<HistoricalTransactionEvent, "at" | "reference"> & {
          hour: number;
          minuteOffset?: number;
          referenceTag: string;
        },
      ) => {
        const minuteOffset = payload.minuteOffset ?? Math.floor(rng() * 45);
        const at = new Date(
          Date.UTC(
            day.getUTCFullYear(),
            day.getUTCMonth(),
            day.getUTCDate(),
            payload.hour,
            minuteOffset,
            Math.floor(rng() * 59),
            Math.floor(rng() * 900),
          ),
        );

        if (at < startDate || at > endDate) return;

        events.push({
          at,
          amountCents: payload.amountCents,
          type: payload.type,
          direction: payload.direction,
          description: payload.description,
          reference: payload.referenceTag,
        });
      };

      if ((dayOfMonth === 1 || dayOfMonth === 15) && !scheduledDays.has(`${isoDay}:income`)) {
        scheduledDays.add(`${isoDay}:income`);
        addEvent({
          amountCents: AdminService.randomAmountCents(
            rng,
            Math.round(baseIncomeCents * 0.82),
            Math.round(baseIncomeCents * 1.08),
          ),
          type: "DEPOSIT",
          direction: "CREDIT",
          description: `Payroll Deposit - ${employers[Math.floor(rng() * employers.length)]}`,
          hour: 9,
          referenceTag: "income",
        });
      }

      if (dayOfMonth >= 1 && dayOfMonth <= 4 && !scheduledDays.has(`${isoDay}:rent`)) {
        scheduledDays.add(`${isoDay}:rent`);
        addEvent({
          amountCents: AdminService.randomAmountCents(rng, 95000, 280000),
          type: "BILL_PAYMENT",
          direction: "DEBIT",
          description: `Rent Payment - ${rentVendors[Math.floor(rng() * rentVendors.length)]}`,
          hour: 11,
          referenceTag: "rent",
        });
      }

      if (dayOfMonth >= 9 && dayOfMonth <= 23 && rng() < 0.13) {
        addEvent({
          amountCents: AdminService.randomAmountCents(rng, 4200, 29000),
          type: "BILL_PAYMENT",
          direction: "DEBIT",
          description: `Utility Bill - ${utilityVendors[Math.floor(rng() * utilityVendors.length)]}`,
          hour: 12,
          referenceTag: "utilities",
        });
      }

      const dailyActivityChance = weekday === 0 || weekday === 6 ? 0.24 : 0.46;
      if (rng() < dailyActivityChance) {
        const activityCount = rng() < 0.15 ? 2 : 1;
        for (let i = 0; i < activityCount; i += 1) {
          const template = AdminService.choose(rng, [
            { weight: 30, value: "groceries" as const },
            { weight: 18, value: "dining" as const },
            { weight: 14, value: "fuel" as const },
            { weight: 10, value: "subscription" as const },
            { weight: 12, value: "transfer_out" as const },
            { weight: 9, value: "transfer_in" as const },
            { weight: 7, value: "cash_withdrawal" as const },
          ]);

          if (template === "transfer_in") {
            addEvent({
              amountCents: AdminService.randomAmountCents(rng, 8000, 85000),
              type: "CREDIT",
              direction: "CREDIT",
              description: "Incoming Transfer - Verified Counterparty",
              hour: 14,
              minuteOffset: Math.floor(rng() * 50),
              referenceTag: "transfer_in",
            });
            continue;
          }

          if (template === "transfer_out") {
            addEvent({
              amountCents: AdminService.randomAmountCents(rng, 7000, 78000),
              type: "TRANSFER",
              direction: "DEBIT",
              description: "Transfer to External Account",
              hour: 13,
              minuteOffset: Math.floor(rng() * 50),
              referenceTag: "transfer_out",
            });
            continue;
          }

          if (template === "cash_withdrawal") {
            addEvent({
              amountCents: AdminService.randomAmountCents(rng, 2000, 22000),
              type: "WITHDRAWAL",
              direction: "DEBIT",
              description: "ATM Cash Withdrawal",
              hour: 17,
              minuteOffset: Math.floor(rng() * 55),
              referenceTag: "withdrawal",
            });
            continue;
          }

          if (template === "subscription") {
            addEvent({
              amountCents: AdminService.randomAmountCents(rng, 899, 2999),
              type: "BILL_PAYMENT",
              direction: "DEBIT",
              description: "Subscription Renewal",
              hour: 7,
              minuteOffset: Math.floor(rng() * 50),
              referenceTag: "subscription",
            });
            continue;
          }

          const merchant = merchantNames[Math.floor(rng() * merchantNames.length)];
          const descriptor =
            template === "fuel"
              ? `Fuel Purchase - ${merchant}`
              : template === "dining"
                ? `Card Purchase - ${merchant}`
                : `Grocery Purchase - ${merchant}`;

          addEvent({
            amountCents:
              template === "fuel"
                ? AdminService.randomAmountCents(rng, 2800, 14000)
                : template === "dining"
                  ? AdminService.randomAmountCents(rng, 1800, 16500)
                  : AdminService.randomAmountCents(rng, 4200, 26000),
            type: "DEBIT",
            direction: "DEBIT",
            description: descriptor,
            hour: 18,
            minuteOffset: Math.floor(rng() * 55),
            referenceTag: template,
          });
        }
      }
    }

    events.sort((a, b) => a.at.getTime() - b.at.getTime());

    let previous = startDate.getTime() - 1;
    for (const event of events) {
      if (event.at.getTime() <= previous) {
        event.at = new Date(previous + 1000);
      }
      previous = event.at.getTime();
    }

    return events;
  }

  //  Dashboard Analytics 

  static async getDashboardAnalytics(options: AnalyticsOptions = {}) {
    const days = options.days ?? 30;
    const recentLimit = options.recentLimit ?? 10;
    const now = new Date();
    const rangeStart = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    try {
      const [
        totalUsers,
        activeUsers,
        pendingUsers,
        totalAccounts,
        totalTransactions,
        pendingTransactions,
        completedAggregate,
        kycPending,
        kycApproved,
        fraudAlerts,
        recentTransactions,
        recentUsers,
        transactionVolume,
        userGrowth,
      ] = await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { status: "ACTIVE" } }),
        prisma.user.count({ where: { status: "PENDING_VERIFICATION" } }),
        prisma.account.count(),
        prisma.transaction.count(),
        prisma.transaction.count({ where: { status: "PENDING" } }),
        prisma.transaction.aggregate({
          where: { status: "COMPLETED", createdAt: { gte: rangeStart } },
          _sum: { amount: true, fee: true },
          _count: { _all: true },
        }),
        prisma.user.count({
          where: { kycStatus: { in: ["PENDING_DOCUMENTS", "UNDER_REVIEW"] } },
        }),
        prisma.user.count({ where: { kycStatus: "APPROVED" } }),
        prisma.fraudDetectionLog.count({
          where: {
            createdAt: { gte: sevenDaysAgo },
            riskLevel: { in: ["HIGH", "CRITICAL"] },
          },
        }),
        prisma.transaction.findMany({
          take: recentLimit,
          orderBy: { createdAt: "desc" },
          include: {
            fromAccount: {
              select: {
                accountNumber: true,
                user: { select: { firstName: true, lastName: true } },
              },
            },
            toAccount: { select: { accountNumber: true } },
          },
        }),
        prisma.user.findMany({
          take: recentLimit,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
            status: true,
            kycStatus: true,
            createdAt: true,
          },
        }),
        prisma.transaction.groupBy({
          by: ["status"],
          where: { createdAt: { gte: rangeStart } },
          _count: { _all: true },
          _sum: { amount: true, fee: true },
        }),
        prisma.user.groupBy({
          by: ["status"],
          _count: { _all: true },
        }),
      ]);

      const totalVolume = AdminService.toSafeNumber(completedAggregate._sum.amount);
      const totalFees = AdminService.toSafeNumber(completedAggregate._sum.fee);

      return {
        overview: {
          totalUsers,
          activeUsers,
          pendingUsers,
          totalAccounts,
          totalTransactions,
          pendingTransactions,
          kycPending,
          kycApproved,
          fraudAlerts,
          totalVolume30d: totalVolume,
          totalFees30d: totalFees,
          completedTransactionsInRange: completedAggregate._count._all ?? 0,
          rangeDays: days,
        },
        recentTransactions: recentTransactions.map((tx) => ({
          ...tx,
          amount: AdminService.toSafeNumber(tx.amount),
          fee: AdminService.toSafeNumber(tx.fee),
        })),
        recentUsers,
        transactionVolume: transactionVolume.map((row) => ({
          status: row.status,
          count:
            typeof row._count === "number" ? row._count : row._count?._all ?? 0,
          totalAmount: AdminService.toSafeNumber(row._sum.amount),
          totalFees: AdminService.toSafeNumber(row._sum.fee),
        })),
        userGrowth: userGrowth.map((row) => ({
          status: row.status,
          count:
            typeof row._count === "number" ? row._count : row._count?._all ?? 0,
        })),
      };
    } catch (error) {
      logger.error(
        { error, days, recentLimit },
        "Failed to compute admin analytics dashboard",
      );

      if (error instanceof APIError) throw error;

      if (
        error instanceof Prisma.PrismaClientInitializationError ||
        error instanceof Prisma.PrismaClientRustPanicError ||
        error instanceof Prisma.PrismaClientUnknownRequestError
      ) {
        throw new APIError(
          503,
          "DATABASE_UNAVAILABLE",
          "Analytics service is temporarily unavailable",
        );
      }

      throw new APIError(
        500,
        "ANALYTICS_FETCH_FAILED",
        "Unable to load analytics data",
      );
    }
  }

  //  User Management 

  static async listAllUsers(
    page: number,
    limit: number,
    filters?: {
      role?: string;
      status?: string;
      kycStatus?: string;
      search?: string;
    },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.UserWhereInput = {};

    if (filters?.role) where.role = filters.role as any;
    if (filters?.status) where.status = filters.status as UserStatus;
    if (filters?.kycStatus) where.kycStatus = filters.kycStatus as KYCStatus;
    if (filters?.search) {
      where.OR = [
        { email: { contains: filters.search, mode: "insensitive" } },
        { firstName: { contains: filters.search, mode: "insensitive" } },
        { lastName: { contains: filters.search, mode: "insensitive" } },
        { phone: { contains: filters.search, mode: "insensitive" } },
      ];
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          role: true,
          status: true,
          accountStatus: true,
          kycStatus: true,
          mfaEnabled: true,
          riskscore: true,
          lastLoginAt: true,
          createdAt: true,
          _count: { select: { accounts: true, sessions: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);

    return {
      data: users,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  static async getUserDetail(userId: string) {
    const [user, recentTransactions] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        include: {
          accounts: {
            select: {
              id: true,
              accountNumber: true,
              type: true,
              status: true,
              balance: true,
              availableBalance: true,
              currency: true,
              createdAt: true,
            },
          },
          addresses: true,
          kycDocuments: { orderBy: { createdAt: "desc" } },
          devices: { orderBy: { lastUsedAt: "desc" }, take: 10 },
          _count: {
            select: {
              loginAttempts: true,
              sessions: true,
              accounts: true,
              notifications: true,
            },
          },
        },
      }),
      prisma.transaction.findMany({
        where: {
          OR: [
            { fromAccount: { is: { userId } } },
            { toAccount: { is: { userId } } },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 12,
        select: {
          transactionId: true,
          type: true,
          status: true,
          amount: true,
          fee: true,
          description: true,
          createdAt: true,
          fromAccountId: true,
          toAccountId: true,
        },
      }),
    ]);

    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const totalBalance = user.accounts.reduce(
      (sum, account) => sum + AdminService.toSafeNumber(account.balance),
      0,
    );
    const totalAvailableBalance = user.accounts.reduce(
      (sum, account) =>
        sum + AdminService.toSafeNumber(account.availableBalance),
      0,
    );

    const hasTransactionPin = Boolean(user.transactionPinHash);
    const sanitizedUser = AdminService.sanitizeUser(user);

    return {
      ...sanitizedUser,
      hasTransactionPin,
      accounts: user.accounts.map((a) => ({
        ...a,
        balance: AdminService.toSafeNumber(a.balance),
        availableBalance: AdminService.toSafeNumber(a.availableBalance),
      })),
      financialSummary: {
        totalBalance,
        totalAvailableBalance,
        accountCount: user.accounts.length,
        currency: user.accounts[0]?.currency || "USD",
      },
      recentActivity: recentTransactions.map((tx) => ({
        ...tx,
        amount: AdminService.toSafeNumber(tx.amount),
        fee: AdminService.toSafeNumber(tx.fee),
      })),
    };
  }

  static async updateUserRole(userId: string, role: string, adminId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const updated = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const u = await tx.user.update({
        where: { id: userId },
        data: { role: role as any },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "PERMISSION_CHANGE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({ oldRole: user.role, newRole: role }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      return u;
    });

    logger.info({ userId, oldRole: user.role, newRole: role, adminId }, "User role updated");
    return AdminService.sanitizeUser(updated);
  }

  private static generateTransactionId() {
    return `TXN-${Date.now()}-${crypto
      .randomBytes(4)
      .toString("hex")
      .toUpperCase()}`;
  }

  private static async getAccountForUser(
    tx: Prisma.TransactionClient,
    userId: string,
    accountId: string,
  ) {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    if (!account || account.userId !== userId) {
      throw new APIError(404, "ACCOUNT_NOT_FOUND", "Account not found");
    }
    if (account.status === "CLOSED") {
      throw new APIError(400, "ACCOUNT_CLOSED", "Account is closed");
    }
    if (account.status === "FROZEN") {
      throw new APIError(403, "ACCOUNT_FROZEN", "Account is frozen");
    }
    return account;
  }

  static async updateAccountStatus(
    userId: string,
    status: AccountLifecycleStatus,
    adminId: string,
    reason?: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: userId },
        data: { accountStatus: status },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "ACCOUNT_CHANGE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({
            oldAccountStatus: user.accountStatus,
            newAccountStatus: status,
            reason,
          }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      return u;
    });

    logger.info(
      { userId, oldStatus: user.accountStatus, newStatus: status, adminId },
      "Account lifecycle status updated",
    );
    return AdminService.sanitizeUser(updated);
  }

  static async updateUserDetails(
    userId: string,
    data: {
      firstName?: string;
      lastName?: string;
      email?: string;
      phone?: string;
      dateOfBirth?: Date;
      address?: {
        line1: string;
        line2?: string;
        city: string;
        state: string;
        postalCode: string;
        country: string;
      };
    },
    adminId: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    if (data.email && data.email !== user.email) {
      const existingEmail = await prisma.user.findFirst({
        where: { email: data.email },
        select: { id: true },
      });
      if (existingEmail) {
        throw new APIError(409, "EMAIL_IN_USE", "Email already in use");
      }
    }

    if (data.phone && data.phone !== user.phone) {
      const existingPhone = await prisma.user.findFirst({
        where: { phone: data.phone },
        select: { id: true },
      });
      if (existingPhone) {
        throw new APIError(409, "PHONE_IN_USE", "Phone already in use");
      }
    }

    return await prisma.$transaction(async (tx) => {
      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          ...(data.firstName && { firstName: data.firstName }),
          ...(data.lastName && { lastName: data.lastName }),
          ...(data.email && { email: data.email }),
          ...(data.phone && { phone: data.phone }),
          ...(data.dateOfBirth && { dateOfBirth: data.dateOfBirth }),
        },
      });

      if (data.address) {
        const existing = await tx.address.findFirst({
          where: { userId },
          orderBy: { createdAt: "desc" },
        });

        const street =
          data.address.line1 +
          (data.address.line2 ? `, ${data.address.line2}` : "");

        if (existing) {
          await tx.address.update({
            where: { id: existing.id },
            data: {
              street,
              city: data.address.city,
              state: data.address.state,
              postalCode: data.address.postalCode,
              country: data.address.country,
            },
          });
        } else {
          await tx.address.create({
            data: {
              userId,
              type: "HOME",
              street,
              city: data.address.city,
              state: data.address.state,
              postalCode: data.address.postalCode,
              country: data.address.country,
            },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "PROFILE_UPDATE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({ changes: data }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      return AdminService.sanitizeUser(updatedUser);
    });
  }

  static async updateUserAvatar(userId: string, avatarKey: string, adminId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: userId },
        data: { avatarKey },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "PROFILE_UPDATE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({ action: "UPDATE_AVATAR", avatarKey }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      return u;
    });

    logger.info({ userId, adminId }, "User avatar updated");
    return AdminService.sanitizeUser(updated);
  }

  static async resetUserPassword(userId: string, adminId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const temporaryPassword = PasswordService.generateRandom(16);
    const passwordHash = await PasswordService.hash(temporaryPassword);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, passwordChangedAt: new Date() },
      });

      await tx.session.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true, revokedAt: new Date(), expiresAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "ACCOUNT_CHANGE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({ action: "RESET_PASSWORD" }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });
    });

    logger.warn({ userId, adminId }, "Password reset by admin");
    return { temporaryPassword };
  }

  static async overrideUserPassword(
    userId: string,
    newPassword: string,
    adminId: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const strength = PasswordService.validateStrength(newPassword);
    if (!strength.isValid) {
      throw new APIError(400, "WEAK_PASSWORD", strength.errors.join(", "));
    }

    const passwordHash = await PasswordService.hash(newPassword);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, passwordChangedAt: new Date() },
      });

      await tx.session.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true, revokedAt: new Date(), expiresAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "ACCOUNT_CHANGE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({ action: "OVERRIDE_PASSWORD" }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });
    });

    logger.warn({ userId, adminId }, "Password overridden by admin");
    return { success: true };
  }

  static async generateBankingAuthCode(userId: string, adminId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const code = crypto.randomInt(0, 10 ** 8).toString().padStart(8, "0");
    const codeHash = await PasswordService.hash(code);
    const last4 = code.slice(-4);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          bankingAuthCodeHash: codeHash,
          bankingAuthCodeLast4: last4,
          bankingAuthCodeSetAt: new Date(),
          bankingAuthCodeExpiresAt: expiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "ACCOUNT_CHANGE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({ action: "GENERATE_AUTH_CODE" }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });
    });

    logger.info({ userId, adminId }, "Banking authorization code generated");
    return { code, expiresAt };
  }

  static async sendUserEmail(
    userId: string,
    subject: string,
    message: string,
    adminId: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const escapeHtml = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    const html = `
      <h2>${escapeHtml(subject)}</h2>
      <p>${escapeHtml(message).replace(/\n/g, "<br />")}</p>
    `;

    const sent = await EmailService.send(user.email, subject, html, message);

    await prisma.auditLog.create({
      data: {
        userId: adminId,
        action: "DATA_ACCESS",
        resourceType: "USER",
        resourceId: userId,
        changes: JSON.stringify({ action: "SEND_EMAIL", subject }),
        result: sent ? "SUCCESS" : "FAILED",
        ipAddress: "",
        errorMessage: sent ? undefined : "Mailjet send failed",
      },
    });

    if (!sent) {
      throw new APIError(502, "EMAIL_FAILED", "Email delivery failed");
    }

    return { success: true };
  }

  static async getUserLoginActivity(userId: string, limit: number = 20) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const attempts = await prisma.loginAttempt.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 100),
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        success: true,
        reason: true,
        createdAt: true,
      },
    });

    return attempts;
  }

  static async createManualTransaction(
    userId: string,
    adminId: string,
    payload: {
      type: TransactionType;
      amount: number;
      description: string;
      reference?: string;
      fromAccountId?: string;
      toAccountId?: string;
      timestamp?: Date;
      allowNegative?: boolean;
      skipApproval?: boolean; // If true, transaction completes immediately
    },
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const debitTypes = new Set<TransactionType>([
      "DEBIT",
      "WITHDRAWAL",
      "FEE",
      "BILL_PAYMENT",
    ]);
    const creditTypes = new Set<TransactionType>([
      "CREDIT",
      "DEPOSIT",
      "INTEREST",
    ]);
    // TRANSFER requires both accounts; WIRE_TRANSFER can be single-sided (admin debit/credit)
    if (payload.type === "TRANSFER") {
      if (!payload.fromAccountId || !payload.toAccountId) {
        throw new APIError(
          400,
          "ACCOUNT_REQUIRED",
          "From and to accounts are required for transfers",
        );
      }
    }

    if (payload.type === "WIRE_TRANSFER") {
      if (!payload.fromAccountId && !payload.toAccountId) {
        throw new APIError(
          400,
          "ACCOUNT_REQUIRED",
          "At least one account is required for wire transfers",
        );
      }
    }

    if (debitTypes.has(payload.type) && !payload.fromAccountId) {
      throw new APIError(
        400,
        "ACCOUNT_REQUIRED",
        "From account is required for debits",
      );
    }

    if (creditTypes.has(payload.type) && !payload.toAccountId) {
      throw new APIError(
        400,
        "ACCOUNT_REQUIRED",
        "To account is required for credits",
      );
    }

    const transactionId = AdminService.generateTransactionId();
    const amount = BigInt(Math.round(payload.amount * 100));
    const createdAt = payload.timestamp || new Date();

    // For admin transactions, set requiresApproval=true and status=PENDING
    // Auto-approval will happen after 1 minute if no fraud is detected
    const requiresApproval = !payload.skipApproval;
    const initialStatus = requiresApproval ? "PENDING" : "COMPLETED";

    return await prisma.$transaction(async (tx) => {
      let fromAccount;
      let toAccount;

      if (payload.fromAccountId) {
        fromAccount = await AdminService.getAccountForUser(
          tx,
          userId,
          payload.fromAccountId,
        );
      }
      if (payload.toAccountId) {
        toAccount = await AdminService.getAccountForUser(
          tx,
          userId,
          payload.toAccountId,
        );
      }

      if (fromAccount && toAccount && fromAccount.currency !== toAccount.currency) {
        throw new APIError(
          400,
          "CURRENCY_MISMATCH",
          "Accounts must have matching currency",
        );
      }

      const currency = fromAccount?.currency || toAccount?.currency || "USD";

      const transaction = await tx.transaction.create({
        data: {
          transactionId,
          fromAccountId: payload.fromAccountId || null,
          toAccountId: payload.toAccountId || null,
          type: payload.type,
          status: initialStatus,
          amount,
          fee: BigInt(0),
          description: payload.description,
          reference: payload.reference,
          requiresApproval,
          createdBy: adminId,
          approvedBy: !requiresApproval ? adminId : null,
          approvedAt: !requiresApproval ? createdAt : null,
          completedAt: !requiresApproval ? createdAt : null,
          currency,
          createdAt,
        },
      });

      // Only create ledger entries if transaction will be auto-completed
      // For admin transactions marked as PENDING, we still create ledger entries
      // to update balances immediately, but flag them for potential reversal if fraud is detected
      if (payload.fromAccountId && payload.toAccountId) {
        await LedgerService.createDoubleEntry(
          {
            transactionId,
            fromAccountId: payload.fromAccountId,
            fromAmount: amount,
            toAccountId: payload.toAccountId,
            toAmount: amount,
            description: payload.description,
            allowNegative: payload.allowNegative,
          },
          tx,
        );
      } else if (payload.fromAccountId) {
        await LedgerService.createEntry(
          {
            transactionId,
            accountId: payload.fromAccountId,
            type: "DEBIT",
            amount,
            description: payload.description,
            reference: payload.reference,
            recordedBy: adminId,
            allowNegative: payload.allowNegative,
          },
          tx,
        );
      } else if (payload.toAccountId) {
        await LedgerService.createEntry(
          {
            transactionId,
            accountId: payload.toAccountId,
            type: "CREDIT",
            amount,
            description: payload.description,
            reference: payload.reference,
            recordedBy: adminId,
          },
          tx,
        );
      }

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "TRANSACTION",
          resourceType: "TRANSACTION",
          resourceId: transactionId,
          changes: JSON.stringify({
            action: "MANUAL_TRANSACTION",
            type: payload.type,
            amount: payload.amount,
            userId,
            requiresApproval,
            status: initialStatus,
          }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      return {
        ...transaction,
        amount: Number(transaction.amount),
        fee: Number(transaction.fee),
      };
    });
  }

  static async creditUserAccount(
    userId: string,
    adminId: string,
    payload: { accountId: string; amount: number; note?: string; reference?: string; type?: TransactionType },
  ) {
    const creditTypes = new Set<TransactionType>(["CREDIT", "DEPOSIT", "INTEREST", "WIRE_TRANSFER"]);
    const txType: TransactionType = payload.type && creditTypes.has(payload.type) ? payload.type : "CREDIT";
    const result = await AdminService.createManualTransaction(userId, adminId, {
      type: txType,
      amount: payload.amount,
      description: payload.note || "Admin credit",
      reference: payload.reference,
      toAccountId: payload.accountId,
    });

    // Schedule auto-approval for pending transactions
    if (result.status === "PENDING") {
      AutoApprovalService.scheduleAutoApproval(result.transactionId);
    }

    return result;
  }

  static async debitUserAccount(
    userId: string,
    adminId: string,
    payload: {
      accountId: string;
      amount: number;
      note?: string;
      reference?: string;
      allowNegative?: boolean;
      type?: TransactionType;
    },
  ) {
    const debitTypes = new Set<TransactionType>(["DEBIT", "WITHDRAWAL", "FEE", "BILL_PAYMENT", "WIRE_TRANSFER"]);
    const txType: TransactionType = payload.type && debitTypes.has(payload.type) ? payload.type : "DEBIT";
    const result = await AdminService.createManualTransaction(userId, adminId, {
      type: txType,
      amount: payload.amount,
      description: payload.note || "Admin debit",
      reference: payload.reference,
      fromAccountId: payload.accountId,
      allowNegative: payload.allowNegative,
    });

    // Schedule auto-approval for pending transactions
    if (result.status === "PENDING") {
      AutoApprovalService.scheduleAutoApproval(result.transactionId);
    }

    return result;
  }

  static async deleteUser(userId: string, adminId: string, hardDelete: boolean = false) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    if (hardDelete) {
      try {
        await prisma.user.delete({ where: { id: userId } });
        await prisma.auditLog.create({
          data: {
            userId: adminId,
            action: "ACCOUNT_CHANGE",
            resourceType: "USER",
            resourceId: userId,
            changes: JSON.stringify({ action: "HARD_DELETE" }),
            result: "SUCCESS",
            ipAddress: "",
          },
        });
        logger.warn({ userId, adminId }, "User hard-deleted");
        return;
      } catch (error) {
        logger.error({ error, userId, adminId }, "Hard delete failed");
        throw new APIError(
          409,
          "HARD_DELETE_FAILED",
          "Unable to hard delete user due to existing data links",
        );
      }
    }

    // Soft delete: close all accounts and set user as CLOSED
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Close all accounts
      await tx.account.updateMany({
        where: { userId },
        data: { status: "CLOSED" },
      });

      // Revoke all sessions
      await tx.session.updateMany({
        where: { userId },
        data: { isRevoked: true, revokedAt: new Date(), expiresAt: new Date() },
      });

      // Set user as closed
      await tx.user.update({
        where: { id: userId },
        data: { status: "CLOSED" },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "ACCOUNT_CHANGE",
          resourceType: "USER",
          resourceId: userId,
          changes: JSON.stringify({ action: "DELETE_USER", previousStatus: user.status }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });
    });

    logger.info({ userId, adminId }, "User soft-deleted");
  }

  static async createUserAccount(
    userId: string,
    adminId: string,
    payload: {
      type: AccountType;
      currency?: string;
      initialDeposit?: number;
    },
  ) {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true },
      });

      if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

      const accountNumber = await AdminService.generateUniqueAccountNumber(tx);
      const initialDepositCents = Math.round(payload.initialDeposit || 0);
      const currency = (payload.currency || "USD").toUpperCase();

      const account = await tx.account.create({
        data: {
          userId,
          accountNumber,
          routingNumber: "021000021",
          type: payload.type,
          status: "ACTIVE",
          currency,
          balance: BigInt(initialDepositCents),
          availableBalance: BigInt(initialDepositCents),
          interestRate: AdminService.DEFAULT_ACCOUNT_RATES[payload.type] ?? 0,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "ACCOUNT_CHANGE",
          resourceType: "ACCOUNT",
          resourceId: account.id,
          changes: JSON.stringify({
            action: "CREATE_ACCOUNT_FOR_USER",
            targetUserId: userId,
            type: payload.type,
            currency,
            initialDepositCents,
          }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      logger.info(
        { adminId, userId, accountId: account.id, type: payload.type, currency },
        "Admin created user account",
      );

      return {
        ...account,
        balance: AdminService.toSafeNumber(account.balance),
        availableBalance: AdminService.toSafeNumber(account.availableBalance),
        monthlyFee: AdminService.toSafeNumber(account.monthlyFee),
      };
    });
  }

  static async getUserStatementCsv(
    userId: string,
    accountId: string,
    adminId: string,
  ) {
    const [user, account, transactions] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true },
      }),
      prisma.account.findFirst({
        where: { id: accountId, userId },
        select: { id: true, accountNumber: true },
      }),
      prisma.transaction.findMany({
        where: {
          OR: [{ fromAccountId: accountId }, { toAccountId: accountId }],
        },
        orderBy: { createdAt: "desc" },
        take: 2000,
        select: {
          transactionId: true,
          type: true,
          status: true,
          description: true,
          amount: true,
          fee: true,
          createdAt: true,
        },
      }),
    ]);

    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");
    if (!account) throw new APIError(404, "NOT_FOUND", "Account not found");

    const header =
      "transactionId,type,status,description,amount,fee,createdAt";
    const lines = transactions.map((tx) =>
      [
        tx.transactionId,
        tx.type,
        tx.status,
        `"${(tx.description || "").replace(/"/g, '""')}"`,
        AdminService.formatCsvMoney(tx.amount),
        AdminService.formatCsvMoney(tx.fee),
        tx.createdAt.toISOString(),
      ].join(","),
    );

    await prisma.auditLog.create({
      data: {
        userId: adminId,
        action: "DATA_ACCESS",
        resourceType: "STATEMENT",
        resourceId: account.id,
        changes: JSON.stringify({
          action: "ADMIN_STATEMENT_EXPORT",
          targetUserId: userId,
          rows: lines.length,
        }),
        result: "SUCCESS",
        ipAddress: "",
      },
    });

    return [header, ...lines].join("\n");
  }

  static async generateHistoricalTransactions(
    input: GenerateHistoricalTransactionsInput,
    adminId: string,
  ) {
    const now = new Date();
    const targetStart = AdminService.deriveStartDate(input.duration, now);

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {

      let account = input.accountId
        ? await tx.account.findFirst({
            where: { id: input.accountId, userId: input.userId },
          })
        : await tx.account.findFirst({
            where: { userId: input.userId },
            orderBy: { createdAt: "asc" },
          });

      let accountCreated = false;
      if (!account) {
        const accountNumber = await AdminService.generateUniqueAccountNumber(tx);
        account = await tx.account.create({
          data: {
            userId: input.userId,
            accountNumber,
            routingNumber: "021000021",
            type: "CHECKING",
            status: "ACTIVE",
            currency: "USD",
            balance: 0n,
            availableBalance: 0n,
            interestRate: AdminService.DEFAULT_ACCOUNT_RATES.CHECKING,
          },
        });
        accountCreated = true;
      }

      if (account.status === "CLOSED" || account.status === "FROZEN") {
        throw new APIError(
          400,
          "ACCOUNT_NOT_ELIGIBLE",
          "Cannot generate transactions for this account in its current status",
        );
      }

      const latestTransaction = await tx.transaction.findFirst({
        where: {
          OR: [
            { fromAccountId: account.id },
            { toAccountId: account.id },
          ],
        },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });

      const generationStart = latestTransaction
        ? new Date(
            Math.max(
              targetStart.getTime(),
              AdminService.addMinutes(latestTransaction.createdAt, 1).getTime(),
            ),
          )
        : targetStart;

      if (generationStart >= now) {
        return {
          userId: input.userId,
          accountId: account.id,
          duration: input.duration,
          generatedCount: 0,
          totalCredits: 0,
          totalDebits: 0,
          startingBalance: AdminService.toSafeNumber(account.balance),
          endingBalance: AdminService.toSafeNumber(account.balance),
          accountCreated,
          startDate: generationStart.toISOString(),
          endDate: now.toISOString(),
          message:
            "No generation window available because this account already has recent transactions",
        };
      }

      const duplicateBatchCount = await tx.transaction.count({
        where: {
          OR: [
            { fromAccountId: account.id },
            { toAccountId: account.id },
          ],
          reference: { startsWith: `HIST_GEN:${input.duration}:` },
          createdAt: {
            gte: generationStart,
            lte: now,
          },
        },
      });

      if (duplicateBatchCount > 0 && !input.force) {
        throw new APIError(
          409,
          "HISTORY_ALREADY_GENERATED",
          "Historical data for this period already exists. Set force=true to generate an additional batch.",
          { duplicateBatchCount },
        );
      }

      const plannedEvents = AdminService.buildHistoryEvents({
        startDate: generationStart,
        endDate: now,
        duration: input.duration,
        userId: input.userId,
        accountId: account.id,
      });

      if (plannedEvents.length === 0) {
        return {
          userId: input.userId,
          accountId: account.id,
          duration: input.duration,
          generatedCount: 0,
          totalCredits: 0,
          totalDebits: 0,
          startingBalance: AdminService.toSafeNumber(account.balance),
          endingBalance: AdminService.toSafeNumber(account.balance),
          accountCreated,
          startDate: generationStart.toISOString(),
          endDate: now.toISOString(),
          message: "No events were generated for the selected time range",
        };
      }

      const batchId = crypto.randomBytes(4).toString("hex").toUpperCase();
      const adjustmentRng = AdminService.createSeededRng(
        `${input.userId}:${account.id}:${batchId}:adjust`,
      );
      let runningBalance = account.balance;
      let totalCredits = 0;
      let totalDebits = 0;
      let generatedCount = 0;

      for (let index = 0; index < plannedEvents.length; index += 1) {
        const event = plannedEvents[index]!;
        let amountCents = event.amountCents;

        if (event.direction === "DEBIT") {
          const maxAvailable = AdminService.toSafeNumber(runningBalance);
          if (maxAvailable < 500) continue;
          if (amountCents > maxAvailable) {
            amountCents = Math.max(
              500,
              Math.round(maxAvailable * (0.35 + adjustmentRng() * 0.3)),
            );
          }
        }

        if (amountCents <= 0) continue;

        const amount = BigInt(amountCents);
        const transactionId = AdminService.createHistoryTransactionId();
        const reference = `HIST_GEN:${input.duration}:${batchId}:${index + 1}`;

        if (event.direction === "DEBIT") {
          runningBalance -= amount;
          totalDebits += amountCents;
        } else {
          runningBalance += amount;
          totalCredits += amountCents;
        }

        const fromAccountId = event.direction === "DEBIT" ? account.id : null;
        const toAccountId = event.direction === "CREDIT" ? account.id : null;

        await tx.transaction.create({
          data: {
            transactionId,
            fromAccountId,
            toAccountId,
            type: event.type,
            status: "COMPLETED",
            amount,
            fee: 0n,
            description: event.description,
            reference,
            createdBy: adminId,
            approvedBy: adminId,
            approvedAt: event.at,
            completedAt: event.at,
            currency: account.currency,
            createdAt: event.at,
          },
        });

        await tx.ledgerEntry.create({
          data: {
            ledgerId: `${transactionId}-${event.direction}`,
            transactionId,
            accountId: account.id,
            type: event.direction,
            amount,
            balance: runningBalance,
            description: event.description,
            reference,
            recordedBy: adminId,
            createdAt: event.at,
          },
        });

        generatedCount += 1;
      }

      if (generatedCount === 0) {
        return {
          userId: input.userId,
          accountId: account.id,
          duration: input.duration,
          generatedCount: 0,
          totalCredits: 0,
          totalDebits: 0,
          startingBalance: AdminService.toSafeNumber(account.balance),
          endingBalance: AdminService.toSafeNumber(account.balance),
          accountCreated,
          startDate: generationStart.toISOString(),
          endDate: now.toISOString(),
          message:
            "Generated events were discarded to keep the account from overdrawing",
        };
      }

      await tx.account.update({
        where: { id: account.id },
        data: {
          balance: runningBalance,
          availableBalance: runningBalance,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "TRANSACTION",
          resourceType: "TRANSACTION_HISTORY",
          resourceId: account.id,
          changes: JSON.stringify({
            action: "GENERATE_HISTORICAL_TRANSACTIONS",
            targetUserId: input.userId,
            duration: input.duration,
            generatedCount,
            totalCredits,
            totalDebits,
            batchId,
          }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      logger.info(
        {
          adminId,
          userId: input.userId,
          accountId: account.id,
          generatedCount,
          duration: input.duration,
          batchId,
        },
        "Admin generated historical transactions",
      );

      return {
        userId: input.userId,
        accountId: account.id,
        duration: input.duration,
        generatedCount,
        totalCredits,
        totalDebits,
        startingBalance: AdminService.toSafeNumber(account.balance),
        endingBalance: AdminService.toSafeNumber(runningBalance),
        netChange: totalCredits - totalDebits,
        accountCreated,
        startDate: generationStart.toISOString(),
        endDate: now.toISOString(),
        batchId,
      };
    }, TX_TIMEOUT.GENERATE_TRANSACTIONS);
  }

  static async listAllTransactions(
    page: number,
    limit: number,
    filters?: {
      status?: string;
      type?: string;
      search?: string;
      userId?: string;
      dateFrom?: Date;
      dateTo?: Date;
    },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.TransactionWhereInput = {};
    const andFilters: Prisma.TransactionWhereInput[] = [];

    if (filters?.status) where.status = filters.status as TransactionStatus;
    if (filters?.type) where.type = filters.type as any;
    if (filters?.dateFrom || filters?.dateTo) {
      where.createdAt = {};
      if (filters?.dateFrom) (where.createdAt as any).gte = filters.dateFrom;
      if (filters?.dateTo) (where.createdAt as any).lte = filters.dateTo;
    }
    if (filters?.search) {
      where.OR = [
        { transactionId: { contains: filters.search, mode: "insensitive" } },
        { description: { contains: filters.search, mode: "insensitive" } },
        { reference: { contains: filters.search, mode: "insensitive" } },
        {
          fromAccount: {
            is: {
              user: {
                email: { contains: filters.search, mode: "insensitive" },
              },
            },
          },
        },
        {
          fromAccount: {
            is: {
              user: {
                firstName: { contains: filters.search, mode: "insensitive" },
              },
            },
          },
        },
        {
          fromAccount: {
            is: {
              user: {
                lastName: { contains: filters.search, mode: "insensitive" },
              },
            },
          },
        },
        {
          toAccount: {
            is: {
              user: {
                email: { contains: filters.search, mode: "insensitive" },
              },
            },
          },
        },
        {
          toAccount: {
            is: {
              user: {
                firstName: { contains: filters.search, mode: "insensitive" },
              },
            },
          },
        },
        {
          toAccount: {
            is: {
              user: {
                lastName: { contains: filters.search, mode: "insensitive" },
              },
            },
          },
        },
      ];
    }
    if (filters?.userId) {
      andFilters.push({
        OR: [
          { fromAccount: { is: { userId: filters.userId } } },
          { toAccount: { is: { userId: filters.userId } } },
        ],
      });
    }
    if (andFilters.length > 0) where.AND = andFilters;

    const [transactions, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          fromAccount: {
            select: {
              accountNumber: true,
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
          toAccount: { select: { accountNumber: true } },
        },
      }),
      prisma.transaction.count({ where }),
    ]);

    return {
      data: transactions.map((tx) => ({
        ...tx,
        amount: Number(tx.amount),
        fee: Number(tx.fee),
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  static async approveTransaction(transactionId: string, adminId: string) {
    const transaction = await prisma.transaction.findUnique({
      where: { transactionId },
    });
    if (!transaction) throw new APIError(404, "NOT_FOUND", "Transaction not found");
    if (transaction.status !== "PENDING") {
      throw new APIError(400, "INVALID_STATUS", "Transaction is not pending approval");
    }

    // For internal transfers with both accounts, process via ledger
    if (transaction.fromAccountId && transaction.toAccountId) {
      const { LedgerService } = await import("@modules/ledger/ledger.service");
      await LedgerService.createDoubleEntry({
        transactionId: transaction.transactionId,
        fromAccountId: transaction.fromAccountId,
        fromAmount: transaction.amount,
        toAccountId: transaction.toAccountId,
        toAmount: transaction.amount,
        description: transaction.description,
        fee: transaction.fee,
      });
    }

    const updated = await prisma.transaction.update({
      where: { transactionId },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        approvedAt: new Date(),
        approvedBy: adminId,
      },
    });

    logger.info({ transactionId, adminId }, "Transaction approved by admin");
    return { ...updated, amount: Number(updated.amount), fee: Number(updated.fee) };
  }

  static async rejectTransaction(transactionId: string, reason: string, adminId: string) {
    const transaction = await prisma.transaction.findUnique({
      where: { transactionId },
    });
    if (!transaction) throw new APIError(404, "NOT_FOUND", "Transaction not found");
    if (transaction.status !== "PENDING") {
      throw new APIError(400, "INVALID_STATUS", "Transaction is not pending");
    }

    const updated = await prisma.transaction.update({
      where: { transactionId },
      data: {
        status: "FAILED",
        failureReason: reason,
        approvedBy: adminId,
      },
    });

    logger.info({ transactionId, adminId, reason }, "Transaction rejected by admin");
    return { ...updated, amount: Number(updated.amount), fee: Number(updated.fee) };
  }

  //  KYC Management 

  static async getKYCQueue(page: number, limit: number) {
    const skip = (page - 1) * limit;

    const [documents, total] = await Promise.all([
      prisma.kYCDocument.findMany({
        where: { verificationStatus: { in: ["PENDING", "UNDER_REVIEW"] } },
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              kycStatus: true,
              createdAt: true,
            },
          },
        },
      }),
      prisma.kYCDocument.count({
        where: { verificationStatus: { in: ["PENDING", "UNDER_REVIEW"] } },
      }),
    ]);

    return {
      data: documents,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  static async approveKYC(documentId: string, adminId: string, notes?: string) {
    const doc = await prisma.kYCDocument.findUnique({ where: { id: documentId } });
    if (!doc) throw new APIError(404, "NOT_FOUND", "KYC document not found");

    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Approve the document
      const updatedDoc = await tx.kYCDocument.update({
        where: { id: documentId },
        data: {
          verificationStatus: "APPROVED",
          verifiedAt: new Date(),
          verifiedBy: adminId,
        },
      });

      // Check if all documents for this user are approved
      const pendingDocs = await tx.kYCDocument.count({
        where: { userId: doc.userId, verificationStatus: { not: "APPROVED" }, id: { not: documentId } },
      });

      // If no more pending docs, approve the user's KYC
      if (pendingDocs === 0) {
        await tx.user.update({
          where: { id: doc.userId },
          data: { kycStatus: "APPROVED", kycApprovedAt: new Date(), status: "ACTIVE" },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "PROFILE_UPDATE",
          resourceType: "KYC_DOCUMENT",
          resourceId: documentId,
          changes: JSON.stringify({ action: "APPROVE_KYC", notes, userId: doc.userId }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      logger.info({ documentId, userId: doc.userId, adminId }, "KYC document approved");
      return updatedDoc;
    });
  }

  static async rejectKYC(documentId: string, adminId: string, reason: string) {
    const doc = await prisma.kYCDocument.findUnique({ where: { id: documentId } });
    if (!doc) throw new APIError(404, "NOT_FOUND", "KYC document not found");

    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const updatedDoc = await tx.kYCDocument.update({
        where: { id: documentId },
        data: {
          verificationStatus: "REJECTED",
          verifiedAt: new Date(),
          verifiedBy: adminId,
          rejectionReason: reason,
        },
      });

      await tx.user.update({
        where: { id: doc.userId },
        data: { kycStatus: "REJECTED" },
      });

      await tx.auditLog.create({
        data: {
          userId: adminId,
          action: "PROFILE_UPDATE",
          resourceType: "KYC_DOCUMENT",
          resourceId: documentId,
          changes: JSON.stringify({ action: "REJECT_KYC", reason, userId: doc.userId }),
          result: "SUCCESS",
          ipAddress: "",
        },
      });

      logger.info({ documentId, userId: doc.userId, adminId, reason }, "KYC document rejected");
      return updatedDoc;
    });
  }

  static async setUserKYCStatus(
    userId: string,
    status: "verified" | "pending" | "rejected",
    adminId: string,
    reason?: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const statusMap: Record<"verified" | "pending" | "rejected", KYCStatus> = {
      verified: "APPROVED",
      pending: "UNDER_REVIEW",
      rejected: "REJECTED",
    };

    const newKycStatus = statusMap[status];

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          kycStatus: newKycStatus,
          ...(newKycStatus === "APPROVED"
            ? { kycApprovedAt: new Date(), status: "ACTIVE" }
            : {}),
        },
      });

      await AdminService.createAuditLog(tx, {
        adminId,
        action: "PROFILE_UPDATE",
        resourceType: "USER",
        resourceId: userId,
        changes: {
          action: "SET_KYC_STATUS",
          oldStatus: user.kycStatus,
          newStatus: newKycStatus,
          reason,
        },
      });

      return AdminService.sanitizeUser(updated);
    });
  }

  static async activateDormantAccount(userId: string, adminId: string, reason?: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: { accountStatus: "ACTIVE", status: "ACTIVE" },
      });

      await AdminService.createAuditLog(tx, {
        adminId,
        action: "ACCOUNT_CHANGE",
        resourceType: "USER",
        resourceId: userId,
        changes: {
          action: "ACTIVATE_DORMANT_ACCOUNT",
          oldAccountStatus: user.accountStatus,
          newAccountStatus: "ACTIVE",
          reason,
        },
      });

      return AdminService.sanitizeUser(updated);
    });
  }

  static async clearUserAccount(
    userId: string,
    adminId: string,
    payload: { accountId: string; reason: string },
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const account = await tx.account.findFirst({
        where: { id: payload.accountId, userId },
      });

      if (!account) {
        throw new APIError(404, "ACCOUNT_NOT_FOUND", "Account not found");
      }

      const currentBalance = account.balance;
      if (currentBalance !== 0n) {
        const transactionId = AdminService.generateTransactionId();

        await tx.transaction.create({
          data: {
            transactionId,
            fromAccountId: account.id,
            toAccountId: null,
            type: "DEBIT",
            status: "COMPLETED",
            amount: currentBalance,
            fee: 0n,
            description: `Admin clear account: ${payload.reason}`,
            reference: "ADMIN_CLEAR_ACCOUNT",
            createdBy: adminId,
            approvedBy: adminId,
            approvedAt: new Date(),
            completedAt: new Date(),
            currency: account.currency,
          },
        });

        await tx.ledgerEntry.create({
          data: {
            ledgerId: `${transactionId}-CLEAR`,
            transactionId,
            accountId: account.id,
            type: "DEBIT",
            amount: currentBalance,
            balance: 0n,
            description: `Admin account clear: ${payload.reason}`,
            reference: "ADMIN_CLEAR_ACCOUNT",
            recordedBy: adminId,
          },
        });

        await tx.account.update({
          where: { id: account.id },
          data: { balance: 0n, availableBalance: 0n },
        });
      }

      await AdminService.createAuditLog(tx, {
        adminId,
        action: "ACCOUNT_CHANGE",
        resourceType: "ACCOUNT",
        resourceId: payload.accountId,
        changes: {
          action: "CLEAR_ACCOUNT",
          previousBalance: currentBalance.toString(),
          newBalance: "0",
          reason: payload.reason,
          userId,
        },
      });

      return {
        accountId: payload.accountId,
        previousBalance: Number(currentBalance),
        newBalance: 0,
      };
    }, TX_TIMEOUT.CLEAR_ACCOUNT);
  }

  static async setAccountUsageLimit(
    userId: string,
    adminId: string,
    payload: { dailyLimit: number; monthlyLimit: number; reason?: string },
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const currentDailyLimit = (user as any).dailyTransactionLimit ?? 0n;
    const currentMonthlyLimit = (user as any).monthlyTransactionLimit ?? 0n;

    if (payload.dailyLimit > payload.monthlyLimit) {
      throw new APIError(
        400,
        "INVALID_LIMITS",
        "Daily limit cannot be greater than monthly limit",
      );
    }

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          dailyTransactionLimit: BigInt(Math.round(payload.dailyLimit * 100)),
          monthlyTransactionLimit: BigInt(Math.round(payload.monthlyLimit * 100)),
        },
      });

      await AdminService.createAuditLog(tx, {
        adminId,
        action: "ACCOUNT_CHANGE",
        resourceType: "USER",
        resourceId: userId,
        changes: {
          action: "SET_USAGE_LIMITS",
          oldDailyLimit: currentDailyLimit.toString(),
          oldMonthlyLimit: currentMonthlyLimit.toString(),
          newDailyLimit: (updated as any).dailyTransactionLimit.toString(),
          newMonthlyLimit: (updated as any).monthlyTransactionLimit.toString(),
          reason: payload.reason,
        },
      });

      return {
        userId,
        dailyLimit: Number((updated as any).dailyTransactionLimit),
        monthlyLimit: Number((updated as any).monthlyTransactionLimit),
      };
    });
  }

  static async blockUser(userId: string, adminId: string, reason: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          isBlocked: true,
          blockedAt: new Date(),
          blockedReason: reason,
          status: user.status === "CLOSED" ? user.status : "SUSPENDED",
        },
      });

      await tx.session.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true, revokedAt: new Date(), expiresAt: new Date() },
      });

      await AdminService.createAuditLog(tx, {
        adminId,
        action: "ACCOUNT_CHANGE",
        resourceType: "USER",
        resourceId: userId,
        changes: { action: "BLOCK_USER", reason },
      });

      return AdminService.sanitizeUser(updated);
    });
  }

  static async unblockUser(userId: string, adminId: string, reason?: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          isBlocked: false,
          blockedAt: null,
          blockedReason: null,
          status:
            user.status === "SUSPENDED" && user.accountStatus === "ACTIVE"
              ? "ACTIVE"
              : user.status,
        },
      });

      await AdminService.createAuditLog(tx, {
        adminId,
        action: "ACCOUNT_CHANGE",
        resourceType: "USER",
        resourceId: userId,
        changes: { action: "UNBLOCK_USER", reason },
      });

      return AdminService.sanitizeUser(updated);
    });
  }

  //  Impersonation 

  static async impersonateUser(targetUserId: string, adminId: string) {
    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, kycStatus: true, mfaEnabled: true },
    });

    if (!targetUser) throw new APIError(404, "NOT_FOUND", "User not found");

    // Generate a short-lived token for the target user
    const accessToken = JWTService.generateAccessToken({
      userId: targetUser.id,
      email: targetUser.email,
      role: targetUser.role,
    });

    // Audit log
    await prisma.auditLog.create({
      data: {
        userId: adminId,
        action: "DATA_ACCESS",
        resourceType: "USER",
        resourceId: targetUserId,
        changes: JSON.stringify({ action: "IMPERSONATE", targetEmail: targetUser.email }),
        result: "SUCCESS",
        ipAddress: "",
      },
    });

    logger.warn({ adminId, targetUserId }, "Admin impersonating user");

    return {
      accessToken,
      user: {
        id: targetUser.id,
        email: targetUser.email,
        firstName: targetUser.firstName,
        lastName: targetUser.lastName,
        role: targetUser.role,
        status: targetUser.status,
        kycStatus: targetUser.kycStatus,
        mfaEnabled: targetUser.mfaEnabled,
      },
      impersonatedBy: adminId,
    };
  }
}
