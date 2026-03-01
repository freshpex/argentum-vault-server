// src/modules/compliance/compliance.service.ts
import prisma from "@config/database";
import { logger } from "@utils/logger";
import { Prisma } from "@prisma/client";
import { APIError } from "@middlewares/errorHandler";

export class ComplianceService {
  /**
   * Submit KYC document
   */
  static async submitKYCDocument(
    userId: string,
    data: {
      documentType: string;
      documentNumber: string;
      issuingCountry: string;
      expiryDate?: Date;
      frontImageUrl: string;
      backImageUrl?: string;
    },
  ) {
    const doc = await prisma.kYCDocument.create({
      data: {
        userId,
        type: data.documentType,
        documentNumber: data.documentNumber,
        issuingCountry: data.issuingCountry,
        expiryDate: data.expiryDate,
        fileUrl: data.frontImageUrl,
        verificationStatus: "PENDING",
      },
    });

    // Auto-update user KYC status to PENDING
    await prisma.user.update({
      where: { id: userId },
      data: { kycStatus: "UNDER_REVIEW" },
    });

    logger.info(
      { userId, documentType: data.documentType },
      "KYC document submitted",
    );
    return doc;
  }

  /**
   * Get user KYC documents
   */
  static async getUserKYCDocuments(userId: string) {
    return prisma.kYCDocument.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Admin: Review KYC document
   */
  static async reviewKYCDocument(
    docId: string,
    adminId: string,
    decision: { approved: boolean; notes?: string },
  ) {
    const doc = await prisma.kYCDocument.findUnique({ where: { id: docId } });
    if (!doc) throw new APIError(404, "NOT_FOUND", "Document not found");

    const updated = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const d = await tx.kYCDocument.update({
          where: { id: docId },
          data: {
            verificationStatus: decision.approved ? "VERIFIED" : "REJECTED",
            verifiedAt: new Date(),
            verifiedBy: adminId,
            rejectionReason: decision.approved ? null : decision.notes,
          },
        });

        // If all docs approved → mark user as VERIFIED
        if (decision.approved) {
          const pendingDocs = await tx.kYCDocument.count({
            where: {
              userId: doc.userId,
              verificationStatus: { in: ["PENDING", "REJECTED"] },
              id: { not: docId },
            },
          });
          if (pendingDocs === 0) {
            await tx.user.update({
              where: { id: doc.userId },
              data: { kycStatus: "APPROVED" },
            });
            logger.info({ userId: doc.userId }, "User KYC fully verified");
          }
        } else {
          await tx.user.update({
            where: { id: doc.userId },
            data: { kycStatus: "REJECTED" },
          });
        }

        // Audit log
        await tx.auditLog.create({
          data: {
            userId: adminId,
            action: "DATA_ACCESS",
            resourceType: "KYC_DOCUMENT",
            resourceId: docId,
            changes: JSON.stringify({
              approved: decision.approved,
              notes: decision.notes,
            }),
            result: decision.approved ? "APPROVED" : "REJECTED",
            ipAddress: "",
          },
        });

        return d;
      },
    );

    return updated;
  }

  /**
   * Get pending KYC queue (admin)
   */
  static async getKYCQueue(page: number = 1, limit: number = 20) {
    const skip = (page - 1) * limit;
    const [docs, total] = await Promise.all([
      prisma.kYCDocument.findMany({
        where: { verificationStatus: "PENDING" },
        skip,
        take: limit,
        orderBy: { createdAt: "asc" },
        include: {
          user: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
        },
      }),
      prisma.kYCDocument.count({ where: { verificationStatus: "PENDING" } }),
    ]);

    return {
      data: docs,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Get compliance flags (open issues)
   */
  static async getComplianceFlags(
    page: number = 1,
    limit: number = 20,
    filters?: { type?: string; severity?: string; status?: string },
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.ComplianceFlagWhereInput = {};

    if (filters?.type) where.type = filters.type;
    if (filters?.severity) where.severity = filters.severity;
    if (filters?.status) {
      where.isResolved = filters.status === "RESOLVED";
    }

    const [flags, total] = await Promise.all([
      prisma.complianceFlag.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          account: true,
        },
      }),
      prisma.complianceFlag.count({ where }),
    ]);

    return {
      data: flags,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Resolve a compliance flag
   */
  static async resolveFlag(
    flagId: string,
    adminId: string,
    resolution: { status: string; notes: string },
  ) {
    const flag = await prisma.complianceFlag.findUnique({
      where: { id: flagId },
    });
    if (!flag)
      throw new APIError(404, "NOT_FOUND", "Compliance flag not found");

    const updated = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const f = await tx.complianceFlag.update({
          where: { id: flagId },
          data: {
            isResolved: resolution.status === "RESOLVED",
            resolvedAt: new Date(),
            resolvedBy: adminId,
            resolution: resolution.notes,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: adminId,
            action: "DATA_ACCESS",
            resourceType: "COMPLIANCE_FLAG",
            resourceId: flagId,
            changes: JSON.stringify(resolution),
            result: "SUCCESS",
            ipAddress: "",
          },
        });

        return f;
      },
    );

    logger.info(
      { flagId, adminId, resolution: resolution.status },
      "Compliance flag resolved",
    );
    return updated;
  }

  /**
   * Compliance dashboard stats
   */
  static async getDashboardStats() {
    const [
      pendingKYC,
      openFlags,
      openSARs,
      openCTRs,
      verifiedUsers,
      totalUsers,
    ] = await Promise.all([
      prisma.kYCDocument.count({ where: { verificationStatus: "PENDING" } }),
      prisma.complianceFlag.count({ where: { isResolved: false } }),
      prisma.complianceFlag.count({
        where: { type: "SAR", isResolved: false },
      }),
      prisma.complianceFlag.count({
        where: { type: "CTR", isResolved: false },
      }),
      prisma.user.count({ where: { kycStatus: "APPROVED" } }),
      prisma.user.count(),
    ]);

    return {
      pendingKYC,
      openFlags,
      openSARs,
      openCTRs,
      kycComplianceRate:
        totalUsers > 0 ? ((verifiedUsers / totalUsers) * 100).toFixed(1) : "0",
    };
  }
}
