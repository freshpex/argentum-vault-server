import Mailjet from "node-mailjet";
import { logger } from "@utils/logger";

const mailjet = new Mailjet({
  apiKey: process.env.MAILJET_API_KEY || "",
  apiSecret: process.env.MAILJET_API_SECRET || "",
});

const FROM_EMAIL = process.env.EMAIL_FROM || "noreply@argentumvault.bank";
const FROM_NAME = process.env.EMAIL_FROM_NAME || "Argentum Vault Bank";

function baseLayout(content: string, preheader?: string): string {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Argentum Vault Bank</title>
  ${preheader ? `<span style="display:none;font-size:1px;color:#ffffff;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${preheader}</span>` : ""}
  <style>
    body { margin: 0; padding: 0; background-color: #f8fafc; font-family: 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; }
    .wrapper { max-width: 600px; margin: 0 auto; background-color: #ffffff; }
    .header { background: linear-gradient(135deg, #0F172A 0%, #1E293B 100%); padding: 32px 40px; text-align: center; }
    .header img { height: 40px; }
    .header h1 { color: #DAA520; font-size: 24px; margin: 12px 0 0; font-weight: 700; letter-spacing: 1px; }
    .body { padding: 40px; }
    .body h2 { color: #0F172A; font-size: 22px; margin: 0 0 16px; }
    .body p { color: #475569; font-size: 15px; line-height: 1.7; margin: 0 0 16px; }
    .btn { display: inline-block; padding: 14px 32px; background: #DAA520; color: #0F172A !important; font-weight: 600; text-decoration: none; border-radius: 8px; font-size: 15px; }
    .btn:hover { background: #F0D060; }
    .info-box { background: #f1f5f9; border-left: 4px solid #DAA520; padding: 16px 20px; margin: 24px 0; border-radius: 0 8px 8px 0; }
    .info-box p { margin: 0; color: #334155; font-size: 14px; }
    .footer { background: #f8fafc; padding: 24px 40px; text-align: center; border-top: 1px solid #e2e8f0; }
    .footer p { color: #94a3b8; font-size: 12px; line-height: 1.6; margin: 0; }
    .footer a { color: #DAA520; text-decoration: none; }
    .divider { height: 1px; background: #e2e8f0; margin: 24px 0; }
    @media only screen and (max-width: 620px) {
      .wrapper { width: 100% !important; }
      .body, .header, .footer { padding: 24px 20px !important; }
    }
  </style>
</head>
<body>
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8fafc;padding:20px 0;">
    <tr><td align="center">
      <table class="wrapper" width="600" cellpadding="0" cellspacing="0" style="border-radius:12px;overflow:hidden;box-shadow:0 4px 6px -1px rgba(0,0,0,0.1);">
        <tr><td class="header">
          <h1>🏦 ARGENTUM VAULT</h1>
        </td></tr>
        <tr><td class="body">
          ${content}
        </td></tr>
        <tr><td class="footer">
          <p>
            © ${new Date().getFullYear()} Argentum Vault Bank. All rights reserved.<br>
            <a href="${process.env.FRONTEND_URL || "https://argentumvault.bank"}">Visit Argentum Vault</a> ·
            <a href="${process.env.FRONTEND_URL || "https://argentumvault.bank"}/settings">Manage Preferences</a>
          </p>
          <p style="margin-top:12px;">
            This is an automated message. Please do not reply to this email.<br>
            If you didn't request this, please contact our support team immediately.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

// ── Template Generators ───────────────────────────────────────────────────

export const EmailTemplates = {
  welcome(firstName: string): { subject: string; html: string; text: string } {
    return {
      subject: "Welcome to Argentum Vault Bank",
      html: baseLayout(
        `
        <h2>Welcome aboard, ${firstName}! 🎉</h2>
        <p>Thank you for choosing Argentum Vault Bank — your trusted partner in digital banking.</p>
        <p>Your account has been created successfully. Here's what you can do next:</p>
        <div class="info-box">
          <p><strong>1.</strong> Complete your KYC verification to unlock full features</p>
          <p><strong>2.</strong> Set up Multi-Factor Authentication for enhanced security</p>
          <p><strong>3.</strong> Add a beneficiary to start making transfers</p>
        </div>
        <p style="text-align:center;margin:32px 0;">
          <a href="${process.env.FRONTEND_URL}/dashboard" class="btn">Go to Dashboard</a>
        </p>
        <p>If you have any questions, our support team is available 24/7.</p>
      `,
        `Welcome to Argentum Vault — Start your digital banking journey`,
      ),
      text: `Welcome aboard, ${firstName}! Thank you for choosing Argentum Vault Bank. Visit ${process.env.FRONTEND_URL}/dashboard to get started.`,
    };
  },

  verifyEmail(
    firstName: string,
    code: string,
  ): { subject: string; html: string; text: string } {
    return {
      subject: "Verify Your Email — Argentum Vault Bank",
      html: baseLayout(
        `
        <h2>Verify your email address</h2>
        <p>Hi ${firstName}, please use the verification code below to confirm your email address:</p>
        <div style="text-align:center;margin:32px 0;">
          <div style="display:inline-block;background:#0F172A;color:#DAA520;padding:16px 40px;border-radius:12px;font-size:32px;letter-spacing:8px;font-weight:700;font-family:monospace;">
            ${code}
          </div>
        </div>
        <div class="info-box">
          <p>This code expires in <strong>15 minutes</strong>. Do not share this code with anyone.</p>
        </div>
        <p>If you didn't create an account with Argentum Vault, you can safely ignore this email.</p>
      `,
        `Your verification code is ${code}`,
      ),
      text: `Hi ${firstName}, your Argentum Vault verification code is: ${code}. It expires in 15 minutes.`,
    };
  },

  passwordReset(
    firstName: string,
    resetLink: string,
  ): { subject: string; html: string; text: string } {
    return {
      subject: "Password Reset Request — Argentum Vault Bank",
      html: baseLayout(
        `
        <h2>Password Reset Request</h2>
        <p>Hi ${firstName}, we received a request to reset your password.</p>
        <p style="text-align:center;margin:32px 0;">
          <a href="${resetLink}" class="btn">Reset Password</a>
        </p>
        <div class="info-box">
          <p>⏰ This link expires in <strong>1 hour</strong>.</p>
          <p>🔒 If you didn't request this, please change your password immediately and contact support.</p>
        </div>
        <p style="color:#94a3b8;font-size:13px;">Reset link: ${resetLink}</p>
      `,
        `Reset your Argentum Vault password`,
      ),
      text: `Hi ${firstName}, reset your password here: ${resetLink}. This link expires in 1 hour.`,
    };
  },

  transactionAlert(
    firstName: string,
    tx: {
      type: string;
      amount: string;
      description: string;
      reference: string;
      date: string;
      balance: string;
    },
  ): { subject: string; html: string; text: string } {
    const isCredit = tx.type === "CREDIT" || tx.type === "DEPOSIT";
    const icon = isCredit ? "📈" : "📉";
    const color = isCredit ? "#10B981" : "#EF4444";
    const label = isCredit ? "Received" : "Sent";

    return {
      subject: `${icon} ${label} ${tx.amount} — Argentum Vault`,
      html: baseLayout(
        `
        <h2>${icon} Transaction Alert</h2>
        <p>Hi ${firstName}, here's a summary of your recent transaction:</p>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
          <tr><td style="padding:12px 16px;background:#f8fafc;border-radius:8px 8px 0 0;font-size:14px;color:#64748b;">Type</td>
              <td style="padding:12px 16px;background:#f8fafc;text-align:right;font-weight:600;color:#0F172A;">${tx.type}</td></tr>
          <tr><td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;font-size:14px;color:#64748b;">Amount</td>
              <td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:700;font-size:18px;color:${color};">${isCredit ? "+" : "-"}${tx.amount}</td></tr>
          <tr><td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;font-size:14px;color:#64748b;">Description</td>
              <td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;text-align:right;color:#0F172A;">${tx.description}</td></tr>
          <tr><td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;font-size:14px;color:#64748b;">Reference</td>
              <td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;text-align:right;color:#0F172A;">${tx.reference}</td></tr>
          <tr><td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;font-size:14px;color:#64748b;">Date</td>
              <td style="padding:12px 16px;border-bottom:1px solid #f1f5f9;text-align:right;color:#0F172A;">${tx.date}</td></tr>
          <tr><td style="padding:12px 16px;background:#f8fafc;border-radius:0 0 8px 8px;font-size:14px;color:#64748b;">Balance</td>
              <td style="padding:12px 16px;background:#f8fafc;border-radius:0 0 8px 8px;text-align:right;font-weight:600;color:#0F172A;">${tx.balance}</td></tr>
        </table>
        <p style="text-align:center;">
          <a href="${process.env.FRONTEND_URL}/accounts" class="btn">View Account</a>
        </p>
      `,
        `${label} ${tx.amount} — ${tx.description}`,
      ),
      text: `Hi ${firstName}, ${label} ${tx.amount} for ${tx.description}. Ref: ${tx.reference}. Balance: ${tx.balance}.`,
    };
  },

  securityAlert(
    firstName: string,
    alert: {
      event: string;
      ip: string;
      device: string;
      location: string;
      time: string;
    },
  ): { subject: string; html: string; text: string } {
    return {
      subject: "🔐 Security Alert — Argentum Vault Bank",
      html: baseLayout(
        `
        <h2>🔐 Security Alert</h2>
        <p>Hi ${firstName}, we detected an important security event on your account:</p>
        <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:20px;margin:24px 0;">
          <p style="color:#B91C1C;font-weight:600;margin:0 0 12px;">${alert.event}</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr><td style="padding:4px 0;font-size:14px;color:#64748b;">IP Address</td>
                <td style="padding:4px 0;text-align:right;font-family:monospace;color:#0F172A;">${alert.ip}</td></tr>
            <tr><td style="padding:4px 0;font-size:14px;color:#64748b;">Device</td>
                <td style="padding:4px 0;text-align:right;color:#0F172A;">${alert.device}</td></tr>
            <tr><td style="padding:4px 0;font-size:14px;color:#64748b;">Location</td>
                <td style="padding:4px 0;text-align:right;color:#0F172A;">${alert.location}</td></tr>
            <tr><td style="padding:4px 0;font-size:14px;color:#64748b;">Time</td>
                <td style="padding:4px 0;text-align:right;color:#0F172A;">${alert.time}</td></tr>
          </table>
        </div>
        <p>If this was you, no action is needed. If you don't recognize this activity:</p>
        <p style="text-align:center;margin:24px 0;">
          <a href="${process.env.FRONTEND_URL}/security" class="btn" style="background:#B91C1C;color:#ffffff !important;">Secure My Account</a>
        </p>
      `,
        `Security Alert: ${alert.event}`,
      ),
      text: `Hi ${firstName}, security alert: ${alert.event} from ${alert.ip} (${alert.location}) at ${alert.time}. If this wasn't you, secure your account immediately.`,
    };
  },

  loginNotification(
    firstName: string,
    details: { ip: string; device: string; time: string },
  ): { subject: string; html: string; text: string } {
    return {
      subject: "New Login to Your Account — Argentum Vault",
      html: baseLayout(
        `
        <h2>New Login Detected</h2>
        <p>Hi ${firstName}, a new login was detected on your Argentum Vault account.</p>
        <div class="info-box">
          <p><strong>IP:</strong> ${details.ip}</p>
          <p><strong>Device:</strong> ${details.device}</p>
          <p><strong>Time:</strong> ${details.time}</p>
        </div>
        <p>If this was you, no action is needed. Otherwise, please secure your account immediately.</p>
        <p style="text-align:center;margin:24px 0;">
          <a href="${process.env.FRONTEND_URL}/security" class="btn">Review Security</a>
        </p>
      `,
        `New login from ${details.device}`,
      ),
      text: `Hi ${firstName}, new login from ${details.device} at ${details.ip} on ${details.time}.`,
    };
  },

  kycApproved(firstName: string): {
    subject: string;
    html: string;
    text: string;
  } {
    return {
      subject: "✅ KYC Verification Approved — Argentum Vault",
      html: baseLayout(
        `
        <h2>✅ Identity Verified!</h2>
        <p>Hi ${firstName}, great news! Your identity verification has been approved.</p>
        <p>You now have full access to all Argentum Vault features including:</p>
        <div class="info-box">
          <p>✓ International wire transfers</p>
          <p>✓ Higher transaction limits</p>
          <p>✓ Investment accounts</p>
          <p>✓ Business banking features</p>
        </div>
        <p style="text-align:center;margin:32px 0;">
          <a href="${process.env.FRONTEND_URL}/dashboard" class="btn">Explore Features</a>
        </p>
      `,
        `Your KYC verification has been approved`,
      ),
      text: `Hi ${firstName}, your Argentum Vault KYC verification has been approved. You now have full access to all features.`,
    };
  },

  kycRejected(
    firstName: string,
    reason: string,
  ): { subject: string; html: string; text: string } {
    return {
      subject: "⚠️ KYC Verification Update — Argentum Vault",
      html: baseLayout(
        `
        <h2>⚠️ Verification Needs Attention</h2>
        <p>Hi ${firstName}, unfortunately we were unable to verify your identity. Here's why:</p>
        <div style="background:#FEF3C7;border:1px solid #FDE68A;border-radius:8px;padding:20px;margin:24px 0;">
          <p style="color:#B45309;margin:0;"><strong>Reason:</strong> ${reason}</p>
        </div>
        <p>Please resubmit your documents with the corrections above.</p>
        <p style="text-align:center;margin:32px 0;">
          <a href="${process.env.FRONTEND_URL}/settings" class="btn">Resubmit Documents</a>
        </p>
      `,
        `Action needed on your KYC verification`,
      ),
      text: `Hi ${firstName}, your KYC verification needs attention. Reason: ${reason}. Please resubmit at ${process.env.FRONTEND_URL}/settings.`,
    };
  },
};

// ── Email Service Class ───────────────────────────────────────────────────

export class EmailService {
  /**
   * Send a single email via Mailjet
   */
  static async send(
    to: string,
    subject: string,
    htmlContent: string,
    textContent?: string,
  ): Promise<boolean> {
    try {
      const result = await mailjet.post("send", { version: "v3.1" }).request({
        Messages: [
          {
            From: { Email: FROM_EMAIL, Name: FROM_NAME },
            To: [{ Email: to }],
            Subject: subject,
            HTMLPart: htmlContent,
            TextPart: textContent || subject,
            CustomID: `av-${Date.now()}`,
          },
        ],
      });

      logger.info(
        { to, subject, status: (result.body as any)?.Messages?.[0]?.Status },
        "Mailjet: Email sent",
      );
      return true;
    } catch (err: any) {
      logger.error(
        { err: err.message, to, subject, statusCode: err.statusCode },
        "Mailjet: Send failed",
      );
      return false;
    }
  }

  /**
   * Send bulk emails (up to 50 per call — Mailjet limit)
   */
  static async sendBulk(
    messages: Array<{
      to: string;
      subject: string;
      html: string;
      text?: string;
    }>,
  ): Promise<boolean> {
    try {
      const batch = messages.slice(0, 50).map((msg) => ({
        From: { Email: FROM_EMAIL, Name: FROM_NAME },
        To: [{ Email: msg.to }],
        Subject: msg.subject,
        HTMLPart: msg.html,
        TextPart: msg.text || msg.subject,
      }));

      await mailjet
        .post("send", { version: "v3.1" })
        .request({ Messages: batch });

      logger.info({ count: batch.length }, "Mailjet: Bulk email sent");
      return true;
    } catch (err: any) {
      logger.error(
        { err: err.message, count: messages.length },
        "Mailjet: Bulk send failed",
      );
      return false;
    }
  }

  // ── Convenience Methods ──────────────────────────────────────────────

  static async sendWelcome(email: string, firstName: string) {
    const t = EmailTemplates.welcome(firstName);
    return this.send(email, t.subject, t.html, t.text);
  }

  static async sendVerificationCode(
    email: string,
    firstName: string,
    code: string,
  ) {
    const t = EmailTemplates.verifyEmail(firstName, code);
    return this.send(email, t.subject, t.html, t.text);
  }

  static async sendPasswordReset(
    email: string,
    firstName: string,
    resetLink: string,
  ) {
    const t = EmailTemplates.passwordReset(firstName, resetLink);
    return this.send(email, t.subject, t.html, t.text);
  }

  static async sendTransactionAlert(
    email: string,
    firstName: string,
    tx: {
      type: string;
      amount: string;
      description: string;
      reference: string;
      date: string;
      balance: string;
    },
  ) {
    const t = EmailTemplates.transactionAlert(firstName, tx);
    return this.send(email, t.subject, t.html, t.text);
  }

  static async sendSecurityAlert(
    email: string,
    firstName: string,
    alert: {
      event: string;
      ip: string;
      device: string;
      location: string;
      time: string;
    },
  ) {
    const t = EmailTemplates.securityAlert(firstName, alert);
    return this.send(email, t.subject, t.html, t.text);
  }

  static async sendLoginNotification(
    email: string,
    firstName: string,
    details: { ip: string; device: string; time: string },
  ) {
    const t = EmailTemplates.loginNotification(firstName, details);
    return this.send(email, t.subject, t.html, t.text);
  }

  static async sendKYCApproved(email: string, firstName: string) {
    const t = EmailTemplates.kycApproved(firstName);
    return this.send(email, t.subject, t.html, t.text);
  }

  static async sendKYCRejected(
    email: string,
    firstName: string,
    reason: string,
  ) {
    const t = EmailTemplates.kycRejected(firstName, reason);
    return this.send(email, t.subject, t.html, t.text);
  }
}
