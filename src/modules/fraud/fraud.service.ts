// src/modules/fraud/fraud.service.ts
import prisma from "@config/database";
import { logger } from "@utils/logger";
import { Prisma } from "@prisma/client";
import { NotificationService } from "@modules/notifications/notification.service";

export interface FraudCheckInput {
  userId: string;
  accountId?: string;
  transactionId?: string;
  amount: number; // in cents
  type: string;
  sourceIp?: string;
  deviceFingerprint?: string;
  recipientId?: string;
  country?: string;
}

export interface RiskScore {
  score: number;
  level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  flags: string[];
  action: "ALLOW" | "REVIEW" | "BLOCK";
}

const THRESHOLDS = {
  LARGE_TRANSACTION: 1000000,
  DAILY_LIMIT: 5000000,
  VELOCITY_WINDOW_MS: 3600000,
  VELOCITY_COUNT: 10,
  NEW_ACCOUNT_DAYS: 30,
  HIGH_RISK_COUNTRIES: ["KP", "IR", "SY", "CU", "MM"],
};

export class FraudService {
  static async analyzeTransaction(input: FraudCheckInput): Promise<RiskScore> {
    const flags: string[] = [];
    let score = 0;

    if (input.amount >= THRESHOLDS.LARGE_TRANSACTION) {
      score += 25;
      flags.push("LARGE_AMOUNT");
    }
    if (input.amount >= THRESHOLDS.LARGE_TRANSACTION * 5) {
      score += 20;
      flags.push("VERY_LARGE_AMOUNT");
    }

    const recentCount = await prisma.transaction.count({
      where: {
        fromAccountId: input.accountId || input.userId,
        createdAt: {
          gte: new Date(Date.now() - THRESHOLDS.VELOCITY_WINDOW_MS),
        },
      },
    });
    if (recentCount >= THRESHOLDS.VELOCITY_COUNT) {
      score += 30;
      flags.push("HIGH_VELOCITY");
    } else if (recentCount >= THRESHOLDS.VELOCITY_COUNT / 2) {
      score += 10;
      flags.push("MODERATE_VELOCITY");
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const dailyAgg = await prisma.transaction.aggregate({
      where: {
        fromAccountId: input.accountId || input.userId,
        createdAt: { gte: todayStart },
        status: { in: ["COMPLETED", "PENDING"] },
      },
      _sum: { amount: true },
    });
    const dailyTotal = Number(dailyAgg._sum.amount || 0) + input.amount;
    if (dailyTotal >= THRESHOLDS.DAILY_LIMIT) {
      score += 20;
      flags.push("DAILY_LIMIT_EXCEEDED");
    }

    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { createdAt: true, kycStatus: true },
    });
    if (user) {
      const daysSinceCreation =
        (Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24);
      if (daysSinceCreation < THRESHOLDS.NEW_ACCOUNT_DAYS) {
        score += 15;
        flags.push("NEW_ACCOUNT");
      }
      if (user.kycStatus !== "APPROVED") {
        score += 10;
        flags.push("KYC_INCOMPLETE");
      }
    }

    if (
      input.country &&
      THRESHOLDS.HIGH_RISK_COUNTRIES.includes(input.country.toUpperCase())
    ) {
      score += 40;
      flags.push("HIGH_RISK_COUNTRY");
    }

    const hour = new Date().getHours();
    if (hour >= 2 && hour <= 5) {
      score += 5;
      flags.push("UNUSUAL_HOUR");
    }

    const level: RiskScore["level"] =
      score >= 80
        ? "CRITICAL"
        : score >= 60
          ? "HIGH"
          : score >= 30
            ? "MEDIUM"
            : "LOW";

    const action: RiskScore["action"] =
      score >= 80 ? "BLOCK" : score >= 50 ? "REVIEW" : "ALLOW";

    await prisma.fraudDetectionLog.create({
      data: {
        transactionId: input.transactionId,
        accountId: input.accountId,
        riskScore: score,
        riskLevel: level,
        indicators: JSON.stringify({
          flags,
          action,
          amount: input.amount,
          type: input.type,
          sourceIp: input.sourceIp,
        }),
        isBlocked: action === "BLOCK",
      },
    });

    if (level === "HIGH" || level === "CRITICAL") {
      await NotificationService.notifySecurityAlert(input.userId, {
        event: `High-risk transaction detected (score: ${score})`,
        ip: input.sourceIp,
      });

      logger.warn(
        { userId: input.userId, score, level, flags, action },
        "Fraud alert triggered",
      );
    }

    return { score, level, flags, action };
  }

  static async getAlerts(
    page: number = 1,
    limit: number = 20,
    filters?: { level?: string; action?: string; userId?: string },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.FraudDetectionLogWhereInput = {};

    if (filters?.level) where.riskLevel = filters.level;
    if (filters?.action) where.isBlocked = filters.action === "BLOCK";
    if (filters?.userId) where.accountId = filters.userId;

    const [alerts, total] = await Promise.all([
      prisma.fraudDetectionLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      prisma.fraudDetectionLog.count({ where }),
    ]);

    return {
      data: alerts,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  static async reviewAlert(
    alertId: string,
    adminId: string,
    decision: { action: string; notes: string },
  ) {
    const alert = await prisma.fraudDetectionLog.update({
      where: { id: alertId },
      data: {
        isBlocked: decision.action === "BLOCK",
        reviewedAt: new Date(),
        reviewedBy: adminId,
        reviewNotes: decision.notes,
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: adminId,
        action: "DATA_ACCESS",
        resourceType: "FRAUD_LOG",
        resourceId: alertId,
        changes: JSON.stringify(decision),
        result: "SUCCESS",
        ipAddress: "",
      },
    });

    logger.info(
      { alertId, adminId, decision: decision.action },
      "Fraud alert reviewed",
    );
    return alert;
  }

  static async amlCheck(input: FraudCheckInput) {
    if (input.amount >= 1000000) {
      await prisma.complianceFlag.create({
        data: {
          type: "CTR",
          severity: "MEDIUM",
          description: `Transaction of $${(input.amount / 100).toFixed(2)} requires Currency Transaction Report`,
          accountId: input.accountId,
        },
      });

      logger.info(
        { userId: input.userId, amount: input.amount },
        "CTR filing triggered",
      );
    }

    const recentLarge = await prisma.transaction.count({
      where: {
        fromAccountId: input.accountId || input.userId,
        amount: { gte: BigInt(800000), lt: BigInt(1000000) },
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
    });

    if (recentLarge >= 3) {
      await prisma.complianceFlag.create({
        data: {
          type: "SAR",
          severity: "HIGH",
          description:
            "Potential structuring detected: multiple transactions just below CTR threshold",
          accountId: input.accountId,
        },
      });

      logger.warn(
        { userId: input.userId, recentLarge },
        "Potential structuring detected",
      );
    }
  }
}
