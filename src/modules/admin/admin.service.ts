// src/modules/admin/admin.service.ts
import prisma from "@config/database";
import {
  Prisma,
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
import crypto from "crypto";

export class AdminService {
  //  Dashboard Analytics 

  static async getDashboardAnalytics() {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [
      totalUsers,
      activeUsers,
      pendingUsers,
      totalAccounts,
      totalTransactions,
      pendingTransactions,
      completedTransactionsLast30d,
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
      prisma.transaction.findMany({
        where: { status: "COMPLETED", createdAt: { gte: thirtyDaysAgo } },
        select: { amount: true, fee: true },
      }),
      prisma.user.count({ where: { kycStatus: { in: ["PENDING_DOCUMENTS", "UNDER_REVIEW"] } } }),
      prisma.user.count({ where: { kycStatus: "APPROVED" } }),
      prisma.fraudDetectionLog.count({
        where: { createdAt: { gte: sevenDaysAgo }, riskLevel: { in: ["HIGH", "CRITICAL"] } },
      }),
      prisma.transaction.findMany({
        take: 10,
        orderBy: { createdAt: "desc" },
        include: {
          fromAccount: { select: { accountNumber: true, user: { select: { firstName: true, lastName: true } } } },
          toAccount: { select: { accountNumber: true } },
        },
      }),
      prisma.user.findMany({
        take: 10,
        orderBy: { createdAt: "desc" },
        select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, kycStatus: true, createdAt: true },
      }),
      // Transaction volume per day (last 30 days)
      prisma.transaction.groupBy({
        by: ["status"],
        where: { createdAt: { gte: thirtyDaysAgo } },
        _count: true,
        _sum: { amount: true },
      }),
      // User growth
      prisma.user.groupBy({
        by: ["status"],
        _count: true,
      }),
    ]);

    const totalVolume30d = completedTransactionsLast30d.reduce(
      (sum, tx) => sum + Number(tx.amount),
      0,
    );
    const totalFees30d = completedTransactionsLast30d.reduce(
      (sum, tx) => sum + Number(tx.fee),
      0,
    );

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
        totalVolume30d,
        totalFees30d,
      },
      recentTransactions: recentTransactions.map((tx) => ({
        ...tx,
        amount: Number(tx.amount),
        fee: Number(tx.fee),
      })),
      recentUsers,
      transactionVolume,
      userGrowth,
    };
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
    const user = await prisma.user.findUnique({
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
        _count: { select: { loginAttempts: true, sessions: true, accounts: true, notifications: true } },
      },
    });

    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    return {
      ...user,
      passwordHash: undefined,
      mfaSecret: undefined,
      mfaBackupCodes: undefined,
      transactionPinHash: undefined,
      bankingAuthCodeHash: undefined,
      hasTransactionPin: Boolean(user.transactionPinHash),
      accounts: user.accounts.map((a) => ({
        ...a,
        balance: Number(a.balance),
        availableBalance: Number(a.availableBalance),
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
    return updated;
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
    return updated;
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

      return updatedUser;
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
    return updated;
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
    const transferTypes = new Set<TransactionType>([
      "TRANSFER",
      "WIRE_TRANSFER",
    ]);

    if (transferTypes.has(payload.type)) {
      if (!payload.fromAccountId || !payload.toAccountId) {
        throw new APIError(
          400,
          "ACCOUNT_REQUIRED",
          "From and to accounts are required for transfers",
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
          status: "COMPLETED",
          amount,
          fee: BigInt(0),
          description: payload.description,
          reference: payload.reference,
          createdBy: adminId,
          approvedBy: adminId,
          approvedAt: createdAt,
          completedAt: createdAt,
          currency,
          createdAt,
        },
      });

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
    payload: { accountId: string; amount: number; note?: string; reference?: string },
  ) {
    return AdminService.createManualTransaction(userId, adminId, {
      type: "CREDIT",
      amount: payload.amount,
      description: payload.note || "Admin credit",
      reference: payload.reference,
      toAccountId: payload.accountId,
    });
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
    },
  ) {
    return AdminService.createManualTransaction(userId, adminId, {
      type: "DEBIT",
      amount: payload.amount,
      description: payload.note || "Admin debit",
      reference: payload.reference,
      fromAccountId: payload.accountId,
      allowNegative: payload.allowNegative,
    });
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

  //  Transaction Management 

  static async listAllTransactions(
    page: number,
    limit: number,
    filters?: {
      status?: string;
      type?: string;
      search?: string;
      dateFrom?: Date;
      dateTo?: Date;
    },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.TransactionWhereInput = {};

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
      ];
    }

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

  //  Impersonation 

  static async impersonateUser(targetUserId: string, adminId: string) {
    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, kycStatus: true },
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
      },
      impersonatedBy: adminId,
    };
  }
}
