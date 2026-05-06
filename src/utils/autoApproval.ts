import prisma from "@config/database";
import { logger } from "@utils/logger";
import { TransactionService } from "@modules/transactions/transaction.service";
import { FraudService } from "@modules/fraud/fraud.service";

/**
 * Auto-approval system for pending transactions
 * Automatically approves transactions after 1 minute if no fraud is detected
 */
export class AutoApprovalService {
  private static readonly AUTO_APPROVAL_DELAY_MS = 60 * 1000; // 1 minute
  private static readonly SYSTEM_USER_ID = "SYSTEM_AUTO_APPROVAL";

  /**
   * Schedule auto-approval for a transaction
   * Checks fraud status after the delay and approves if no fraud is detected
   */
  static scheduleAutoApproval(transactionRefId: string): void {
    // Schedule the approval check
    setTimeout(async () => {
      try {
        await AutoApprovalService.autoApproveTransaction(transactionRefId);
      } catch (error) {
        logger.error(
          { error, transactionRefId },
          "Auto-approval check failed",
        );
      }
    }, this.AUTO_APPROVAL_DELAY_MS);
  }

  /**
   * Check and auto-approve a transaction if conditions are met
   */
  private static async autoApproveTransaction(transactionRefId: string): Promise<void> {
    const transaction = await prisma.transaction.findUnique({
      where: { transactionId: transactionRefId },
      include: {
        fromAccount: true,
        toAccount: true,
      },
    });

    if (!transaction) {
      logger.warn({ transactionRefId }, "Transaction not found for auto-approval");
      return;
    }

    // Skip if already processed
    if (transaction.status !== "PENDING") {
      logger.debug({ transactionRefId }, "Transaction already processed, skipping auto-approval");
      return;
    }

    // Check if fraud was flagged during the delay period
    const complianceReview = transaction.complianceReviewId
      ? await prisma.complianceFlag.findUnique({
          where: { id: transaction.complianceReviewId },
        })
      : null;

    // If there's an unresolved compliance flag with HIGH or CRITICAL severity, skip auto-approval
    if (complianceReview && !complianceReview.isResolved && 
        (complianceReview.severity === "HIGH" || complianceReview.severity === "CRITICAL")) {
      logger.info(
        { transactionRefId, type: complianceReview.type, severity: complianceReview.severity },
        "Transaction has unresolved compliance flag, manual review required",
      );
      return;
    }

    // Auto-approve the transaction
    try {
      await TransactionService.processTransaction(
        transactionRefId,
        this.SYSTEM_USER_ID,
      );

      logger.info(
        { transactionRefId },
        "Transaction auto-approved after 1 minute (no fraud detected)",
      );
    } catch (error) {
      logger.error(
        { error, transactionRefId },
        "Failed to auto-approve transaction",
      );
    }
  }

  /**
   * Perform fraud check on a transaction
   */
  static async performFraudCheck(
    userId: string,
    accountId: string,
    amount: number,
    type: string,
  ): Promise<boolean> {
    try {
      const riskScore = await FraudService.analyzeTransaction({
        userId,
        accountId,
        amount,
        type,
      });

      // Return true if no critical issues
      return riskScore.action !== "BLOCK";
    } catch (error) {
      logger.error({ error }, "Fraud check failed");
      return false; // Fail closed
    }
  }
}
