// src/modules/users/user.service.ts
import { UserRole, UserStatus, KYCStatus, Prisma } from "@prisma/client";
import prisma from "@config/database";
import { logger } from "@utils/logger";
import { APIError } from "@middlewares/errorHandler";
import { PasswordService } from "@utils/password";

export class UserService {
  static async getProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        dateOfBirth: true,
        role: true,
        status: true,
        accountStatus: true,
        kycStatus: true,
        mfaEnabled: true,
        lastLoginAt: true,
        avatarKey: true,
        transactionPinHash: true,
        createdAt: true,
        addresses: { orderBy: { createdAt: "desc" }, take: 1 },
        _count: {
          select: { accounts: true, sessions: true },
        },
      },
    });

    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");
    return {
      ...user,
      transactionPinHash: undefined,
      hasTransactionPin: Boolean(user.transactionPinHash),
    };
  }

  static async updateProfile(
    userId: string,
    data: {
      firstName?: string;
      lastName?: string;
      phone?: string;
      dateOfBirth?: Date;
    },
  ) {
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.firstName && { firstName: data.firstName }),
        ...(data.lastName && { lastName: data.lastName }),
        ...(data.phone && { phone: data.phone }),
        ...(data.dateOfBirth && { dateOfBirth: data.dateOfBirth }),
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        dateOfBirth: true,
        role: true,
        status: true,
        kycStatus: true,
        mfaEnabled: true,
      },
    });

    logger.info({ userId, changes: Object.keys(data) }, "Profile updated");
    return user;
  }

  static async updateAddress(
    userId: string,
    data: {
      line1: string;
      line2?: string;
      city: string;
      state: string;
      postalCode: string;
      country: string;
    },
  ) {
    const existing = await prisma.address.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });

    if (existing) {
      const address = await prisma.address.update({
        where: { id: existing.id },
        data: {
          street: data.line1 + (data.line2 ? `, ${data.line2}` : ""),
          city: data.city,
          state: data.state,
          postalCode: data.postalCode,
          country: data.country,
        },
      });
      logger.info({ userId }, "Address updated");
      return address;
    }

    const address = await prisma.address.create({
      data: {
        userId,
        type: "HOME",
        street: data.line1 + (data.line2 ? `, ${data.line2}` : ""),
        city: data.city,
        state: data.state,
        postalCode: data.postalCode,
        country: data.country,
      },
    });
    logger.info({ userId }, "Address created");
    return address;
  }

  static async listUsers(
    page: number = 1,
    limit: number = 20,
    filters?: {
      role?: UserRole;
      status?: UserStatus;
      kycStatus?: KYCStatus;
      search?: string;
    },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.UserWhereInput = {};

    if (filters?.role) where.role = filters.role;
    if (filters?.status) where.status = filters.status;
    if (filters?.kycStatus) where.kycStatus = filters.kycStatus;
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
          lastLoginAt: true,
          createdAt: true,
          _count: { select: { accounts: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);

    return {
      data: users,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  static async getUserById(userId: string) {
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
            currency: true,
          },
        },
        addresses: true,
        kycDocuments: true,
        devices: { orderBy: { lastUsedAt: "desc" }, take: 10 },
        sessions: { where: { expiresAt: { gt: new Date() } } },
        _count: {
          select: { loginAttempts: true, sessions: true },
        },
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
      })),
    };
  }

  static async updateUserStatus(
    userId: string,
    status: UserStatus,
    reason?: string,
    adminId?: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const updated = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const u = await tx.user.update({
          where: { id: userId },
          data: { status },
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
            status: true,
            accountStatus: true,
            kycStatus: true,
            isBlocked: true,
            blockedAt: true,
            blockedReason: true,
            lastLoginAt: true,
            createdAt: true,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: adminId || userId,
            action: "ACCOUNT_CHANGE",
            resourceType: "USER",
            resourceId: userId,
            changes: JSON.stringify({
              oldStatus: user.status,
              newStatus: status,
              reason,
            }),
            result: "SUCCESS",
            ipAddress: "",
          },
        });

        if (status === "SUSPENDED" || status === "CLOSED") {
          await tx.session.updateMany({
            where: { userId, expiresAt: { gt: new Date() } },
            data: { expiresAt: new Date() },
          });
        }

        return u;
      },
    );

    logger.info(
      { userId, oldStatus: user.status, newStatus: status, adminId },
      "User status changed",
    );
    return updated;
  }

  static async updateKYCStatus(
    userId: string,
    kycStatus: KYCStatus,
    adminId: string,
    _notes?: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const updated = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const u = await tx.user.update({
          where: { id: userId },
          data: { kycStatus },
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
            status: true,
            accountStatus: true,
            kycStatus: true,
            isBlocked: true,
            blockedAt: true,
            blockedReason: true,
            lastLoginAt: true,
            createdAt: true,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: adminId,
            action: "PROFILE_UPDATE",
            resourceType: "USER",
            resourceId: userId,
            changes: JSON.stringify({
              oldStatus: user.kycStatus,
              newStatus: kycStatus,
            }),
            result: "SUCCESS",
            ipAddress: "",
          },
        });

        return u;
      },
    );

    logger.info({ userId, kycStatus, adminId }, "KYC status updated");
    return updated;
  }

  static async getNotificationPreferences(userId: string) {
    const pref = await prisma.notificationPreference.findUnique({
      where: { userId },
    });
    return pref;
  }

  static async updateNotificationPreferences(
    userId: string,
    preferences: Array<{
      type: string;
      channel: string;
      enabled: boolean;
    }>,
  ) {
    // Map incoming preference updates to the single-row boolean model
    const updateData: Record<string, boolean> = {};

    for (const pref of preferences) {
      // Map channel preferences
      if (pref.channel === "EMAIL")
        updateData.emailNotifications = pref.enabled;
      if (pref.channel === "SMS") updateData.smsNotifications = pref.enabled;
      if (pref.channel === "PUSH") updateData.pushNotifications = pref.enabled;
      if (pref.channel === "IN_APP")
        updateData.inAppNotifications = pref.enabled;

      // Map type preferences
      if (pref.type === "TRANSACTION_ALERT")
        updateData.transactionAlerts = pref.enabled;
      if (pref.type === "SECURITY_ALERT")
        updateData.securityAlerts = pref.enabled;
      if (pref.type === "PROMOTIONAL")
        updateData.marketingEmails = pref.enabled;
    }

    const result = await prisma.notificationPreference.upsert({
      where: { userId },
      update: updateData,
      create: {
        userId,
        ...updateData,
      },
    });

    return result;
  }

  static async getSecurityOverview(userId: string) {
    const now = new Date();
    const [sessions, devices, loginHistory] = await Promise.all([
      prisma.session.findMany({
        where: { userId, expiresAt: { gt: now }, isRevoked: false },
        orderBy: { updatedAt: "desc" },
        take: 10,
        select: {
          id: true,
          userAgent: true,
          ipAddress: true,
          updatedAt: true,
          createdAt: true,
          expiresAt: true,
          token: true,
        },
      }),
      prisma.device.findMany({
        where: { userId },
        orderBy: { lastUsedAt: "desc" },
        take: 10,
      }),
      prisma.loginAttempt.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 15,
        select: {
          id: true,
          ipAddress: true,
          userAgent: true,
          success: true,
          reason: true,
          createdAt: true,
          email: true,
        },
      }),
    ]);

    return {
      sessions,
      devices,
      loginHistory,
    };
  }

  static async revokeSession(userId: string, sessionId: string) {
    const session = await prisma.session.findFirst({
      where: { id: sessionId, userId },
      select: { id: true },
    });

    if (!session) throw new APIError(404, "NOT_FOUND", "Session not found");

    await prisma.session.update({
      where: { id: sessionId },
      data: { isRevoked: true, revokedAt: new Date(), expiresAt: new Date() },
    });
  }

  static async revokeAllSessions(userId: string, keepSessionId?: string) {
    await prisma.session.updateMany({
      where: {
        userId,
        isRevoked: false,
        ...(keepSessionId ? { id: { not: keepSessionId } } : {}),
      },
      data: { isRevoked: true, revokedAt: new Date(), expiresAt: new Date() },
    });
  }

  static async removeTrustedDevice(userId: string, deviceId: string) {
    const device = await prisma.device.findFirst({
      where: { id: deviceId, userId },
      select: { id: true },
    });

    if (!device) throw new APIError(404, "NOT_FOUND", "Device not found");

    await prisma.device.delete({ where: { id: deviceId } });
  }

  static async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    const valid = await PasswordService.verify(
      currentPassword,
      user.passwordHash,
    );
    if (!valid) {
      throw new APIError(
        400,
        "INVALID_PASSWORD",
        "Current password is incorrect",
      );
    }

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
    });
  }

  static async setTransactionPin(
    userId: string,
    pin: string,
    currentPin?: string,
  ) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { transactionPinHash: true },
    });

    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");

    if (!/^\d{4,8}$/.test(pin)) {
      throw new APIError(
        400,
        "INVALID_PIN",
        "PIN must be 4-8 digits",
      );
    }

    if (user.transactionPinHash) {
      if (!currentPin) {
        throw new APIError(400, "PIN_REQUIRED", "Current PIN is required");
      }

      const valid = await PasswordService.verify(
        currentPin,
        user.transactionPinHash,
      );

      if (!valid) {
        throw new APIError(403, "INVALID_PIN", "Current PIN is incorrect");
      }
    }

    const pinHash = await PasswordService.hash(pin);

    await prisma.user.update({
      where: { id: userId },
      data: { transactionPinHash: pinHash, transactionPinSetAt: new Date() },
    });

    logger.info({ userId }, "Transaction PIN updated");
    return { hasTransactionPin: true };
  }

  static async verifyTransactionPin(userId: string, pin: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { transactionPinHash: true },
    });

    if (!user) throw new APIError(404, "NOT_FOUND", "User not found");
    if (!user.transactionPinHash) {
      throw new APIError(400, "PIN_NOT_SET", "Transaction PIN not set");
    }

    const valid = await PasswordService.verify(pin, user.transactionPinHash);
    if (!valid) {
      throw new APIError(403, "INVALID_PIN", "Invalid transaction PIN");
    }

    return true;
  }
}
