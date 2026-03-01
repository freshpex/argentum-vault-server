import prisma from "@config/database";
import { logger } from "@utils/logger";
import { NotificationType, NotificationChannel, Prisma } from "@prisma/client";
import { EmailService } from "../../services/email.service";
import axios from "axios";

export interface NotificationPayload {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  data?: Record<string, any>;
  channels?: NotificationChannel[];
  actionUrl?: string;
}

export class NotificationService {
  /**
   * Create and dispatch a notification across requested channels
   */
  static async send(payload: NotificationPayload) {
    const {
      userId,
      type,
      title,
      message,
      data,
      channels = ["IN_APP"],
      actionUrl,
    } = payload;

    // Check user preferences
    const prefs = await prisma.notificationPreference.findUnique({
      where: { userId },
    });

    // Determine which channels to actually use based on preferences
    const enabledChannels = channels.filter((ch) => {
      if (!prefs) return true; // No preference record → default all on
      switch (ch) {
        case "EMAIL":
          return prefs.emailNotifications;
        case "SMS":
          return prefs.smsNotifications;
        case "PUSH":
          return prefs.pushNotifications;
        case "IN_APP":
          return prefs.inAppNotifications;
        default:
          return true;
      }
    });

    // Also check type-level preferences
    const typeAllowed =
      !prefs ||
      (() => {
        switch (type) {
          case "TRANSACTION_ALERT":
            return prefs.transactionAlerts;
          case "SECURITY_ALERT":
            return prefs.securityAlerts;
          case "PROMOTIONAL":
            return prefs.marketingEmails;
          default:
            return true;
        }
      })();

    if (!typeAllowed) {
      logger.debug(
        { userId, type },
        "Notification suppressed by user preference",
      );
      return null;
    }

    // Store notification in database
    const notification = await prisma.notification.create({
      data: {
        userId,
        type,
        title,
        message,
        actionUrl: actionUrl || null,
        channels: enabledChannels,
        isRead: false,
      },
    });

    // Dispatch to external channels
    for (const channel of enabledChannels) {
      try {
        switch (channel) {
          case "EMAIL":
            await this.sendEmail(userId, title, message, data);
            break;
          case "SMS":
            await this.sendSMS(userId, title, message);
            break;
          case "PUSH":
            await this.sendPush(userId, title, message, data);
            break;
          case "IN_APP":
            // Already stored above
            break;
        }
      } catch (err) {
        logger.error(
          { err, channel, userId, type },
          "Notification dispatch failed",
        );
      }
    }

    logger.info(
      {
        notificationId: notification.id,
        userId,
        type,
        channels: enabledChannels,
      },
      "Notification sent",
    );
    return notification;
  }

  /**
   * Bulk send (e.g., system-wide announcements)
   */
  static async sendBulk(
    userIds: string[],
    type: NotificationType,
    title: string,
    message: string,
    _data?: Record<string, any>,
  ) {
    const notifications = await prisma.notification.createMany({
      data: userIds.map((userId) => ({
        userId,
        type,
        title,
        message,
        channels: ["IN_APP" as NotificationChannel],
        isRead: false,
      })),
    });

    logger.info({ count: notifications.count, type }, "Bulk notification sent");
    return notifications;
  }

  /**
   * Get user notifications (paginated)
   */
  static async getUserNotifications(
    userId: string,
    page: number = 1,
    limit: number = 20,
    unreadOnly: boolean = false,
  ) {
    const skip = (page - 1) * limit;
    const where: Prisma.NotificationWhereInput = { userId };
    if (unreadOnly) where.isRead = false;

    const [notifications, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    return {
      data: notifications,
      unreadCount,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Mark single notification as read
   */
  static async markAsRead(notificationId: string, userId: string) {
    return prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { isRead: true, readAt: new Date() },
    });
  }

  /**
   * Mark all as read
   */
  static async markAllAsRead(userId: string) {
    return prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
  }

  /**
   * Delete notification
   */
  static async deleteNotification(notificationId: string, userId: string) {
    return prisma.notification.deleteMany({
      where: { id: notificationId, userId },
    });
  }

  // ── Channel Dispatchers ─────────────────────────────────────────────────

  private static async sendEmail(
    userId: string,
    subject: string,
    body: string,
    _data?: Record<string, any>,
  ) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, firstName: true },
    });
    if (!user) return;

    await EmailService.send(user.email, subject, body);
    logger.info({ to: user.email, subject }, "Email sent via Mailjet");
  }

  private static async sendSMS(userId: string, title: string, message: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });
    if (!user?.phone) return;

    const smsWebhook = process.env.SMS_WEBHOOK_URL;
    if (!smsWebhook) {
      logger.warn({ to: user.phone }, "SMS webhook not configured");
      return;
    }

    await axios.post(
      smsWebhook,
      {
        to: user.phone,
        title,
        message,
      },
      { timeout: 10000 },
    );

    logger.info({ to: user.phone, title }, "SMS notification dispatched");
  }

  private static async sendPush(
    userId: string,
    title: string,
    body: string,
    data?: Record<string, any>,
  ) {
    const pushWebhook = process.env.PUSH_WEBHOOK_URL;
    if (!pushWebhook) {
      logger.warn({ userId, title }, "Push webhook not configured");
      return;
    }

    await axios.post(
      pushWebhook,
      {
        userId,
        title,
        body,
        data: data || {},
      },
      { timeout: 10000 },
    );

    logger.info({ userId, title }, "Push notification dispatched");
  }

  // ── Domain-Specific Notification Helpers ────────────────────────────────

  static async notifyTransactionCompleted(
    userId: string,
    txData: {
      amount: number;
      description: string;
      reference: string;
      type: string;
    },
  ) {
    const amountStr = `$${(Math.abs(txData.amount) / 100).toFixed(2)}`;
    const isCredit = txData.amount > 0;

    return this.send({
      userId,
      type: "TRANSACTION_ALERT",
      title: isCredit ? `Received ${amountStr}` : `Sent ${amountStr}`,
      message: `${txData.description} · Ref: ${txData.reference}`,
      data: txData,
      channels: ["IN_APP", "EMAIL", "PUSH"],
    });
  }

  static async notifySecurityAlert(
    userId: string,
    alertData: {
      event: string;
      ip?: string;
      device?: string;
      location?: string;
    },
  ) {
    return this.send({
      userId,
      type: "SECURITY_ALERT",
      title: "Security Alert",
      message: `${alertData.event} detected from ${alertData.location || "unknown location"}`,
      data: alertData,
      channels: ["IN_APP", "EMAIL", "SMS", "PUSH"],
    });
  }

  static async notifyLowBalance(
    userId: string,
    accountName: string,
    balance: number,
  ) {
    return this.send({
      userId,
      type: "ACCOUNT_UPDATE",
      title: "Low Balance Alert",
      message: `Your ${accountName} balance is $${(balance / 100).toFixed(2)}`,
      channels: ["IN_APP", "EMAIL", "PUSH"],
    });
  }
}
