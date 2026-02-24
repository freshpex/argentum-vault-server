// src/modules/audit/audit.service.ts
import prisma from "@config/database";
import { logger } from "@utils/logger";
import { Prisma, AuditActionType } from "@prisma/client";

export interface AuditEntry {
  userId: string;
  action: AuditActionType;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, any>;
  ipAddress: string;
  userAgent?: string;
  result?: string;
}

export class AuditService {
  /**
   * Create an audit log entry
   */
  static async log(entry: AuditEntry): Promise<any | undefined> {
    try {
      const log = await prisma.auditLog.create({
        data: {
          userId: entry.userId,
          action: entry.action,
          resourceType: entry.resourceType,
          resourceId: entry.resourceId || "",
          changes: entry.details ? JSON.stringify(entry.details) : null,
          result: entry.result || "SUCCESS",
          ipAddress: entry.ipAddress,
          userAgent: entry.userAgent,
        },
      });

      logger.debug(
        {
          auditId: log.id,
          action: entry.action,
          resourceType: entry.resourceType,
        },
        "Audit entry recorded",
      );

      return log;
    } catch (err) {
      // Audit logging should never break the main flow
      logger.error({ err, entry }, "Failed to create audit log");
      return undefined;
    }
  }

  /**
   * Get audit logs (admin, paginated with filters)
   */
  static async getLogs(
    page: number = 1,
    limit: number = 50,
    filters?: {
      userId?: string;
      action?: string;
      resource?: string;
      dateFrom?: Date;
      dateTo?: Date;
      search?: string;
    },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.AuditLogWhereInput = {};

    if (filters?.userId) where.userId = filters.userId;
    if (filters?.action) where.action = filters.action as AuditActionType;
    if (filters?.resource) where.resourceType = filters.resource;
    if (filters?.dateFrom || filters?.dateTo) {
      where.createdAt = {};
      if (filters?.dateFrom) where.createdAt.gte = filters.dateFrom;
      if (filters?.dateTo) where.createdAt.lte = filters.dateTo;
    }
    if (filters?.search) {
      where.OR = [
        { resourceType: { contains: filters.search, mode: "insensitive" } },
        { resourceId: { contains: filters.search, mode: "insensitive" } },
      ];
    }

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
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
              role: true,
            },
          },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return {
      data: logs,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Get audit log by ID
   */
  static async getLogById(id: string) {
    const log = await prisma.auditLog.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
          },
        },
      },
    });
    return log;
  }

  /**
   * Get audit summary / stats
   */
  static async getStats(days: number = 30) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const [totalLogs, actionCounts, resourceCounts, recentActivity] =
      await Promise.all([
        prisma.auditLog.count({ where: { createdAt: { gte: since } } }),

        prisma.auditLog.groupBy({
          by: ["action"],
          _count: { action: true },
          where: { createdAt: { gte: since } },
          orderBy: { _count: { action: "desc" } },
          take: 10,
        }),

        prisma.auditLog.groupBy({
          by: ["resourceType"],
          _count: { resourceType: true },
          where: { createdAt: { gte: since } },
          orderBy: { _count: { resourceType: "desc" } },
        }),

        prisma.auditLog.findMany({
          where: { createdAt: { gte: since } },
          take: 20,
          orderBy: { createdAt: "desc" },
          include: {
            user: { select: { email: true, firstName: true, lastName: true } },
          },
        }),
      ]);

    return {
      totalLogs,
      period: `${days} days`,
      topActions: actionCounts.map((a: (typeof actionCounts)[0]) => ({
        action: a.action,
        count: a._count.action,
      })),
      topResources: resourceCounts.map((r: (typeof resourceCounts)[0]) => ({
        resource: r.resourceType,
        count: r._count.resourceType,
      })),
      recentActivity,
    };
  }

  // ── Convenience Helpers ─────────────────────────────────────────────────

  static async logLogin(
    userId: string,
    ip: string,
    userAgent?: string,
    success: boolean = true,
  ) {
    return this.log({
      userId,
      action: success ? "LOGIN" : "FAILED_LOGIN",
      resourceType: "AUTH",
      ipAddress: ip,
      userAgent,
      result: success ? "SUCCESS" : "FAILURE",
    });
  }

  static async logTransaction(
    userId: string,
    transactionId: string,
    _type: string,
    amount: number,
    ip: string,
  ) {
    return this.log({
      userId,
      action: "TRANSACTION",
      resourceType: "TRANSACTION",
      resourceId: transactionId,
      ipAddress: ip,
      details: { amount, type: _type },
    });
  }

  static async logAccountChange(
    userId: string,
    accountId: string,
    _action: string,
    ip: string,
    details?: Record<string, any>,
  ) {
    return this.log({
      userId,
      action: "ACCOUNT_CHANGE",
      resourceType: "ACCOUNT",
      resourceId: accountId,
      ipAddress: ip,
      details,
    });
  }

  static async logAdminAction(
    adminId: string,
    _action: string,
    resourceType: string,
    resourceId: string,
    ip: string,
    details?: Record<string, any>,
  ) {
    return this.log({
      userId: adminId,
      action: "DATA_ACCESS",
      resourceType,
      resourceId,
      ipAddress: ip,
      details,
    });
  }
}
