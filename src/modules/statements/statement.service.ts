import prisma from "@config/database";
import { APIError } from "@middlewares/errorHandler";
import { EmailService } from "@services/email.service";

const formatMoney = (cents: bigint | number) => {
  const value = typeof cents === "bigint" ? Number(cents) : cents;
  return (value / 100).toFixed(2);
};

export class StatementService {
  static async getCsv(userId: string, accountId: string): Promise<string> {
    const account = await prisma.account.findFirst({
      where: { id: accountId, userId },
      select: { id: true },
    });

    if (!account) {
      throw new APIError(404, "NOT_FOUND", "Account not found");
    }

    const transactions = await prisma.transaction.findMany({
      where: {
        OR: [{ fromAccountId: accountId }, { toAccountId: accountId }],
      },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });

    const header = "transactionId,type,status,description,amount,fee,createdAt";
    const lines = transactions.map((tx) =>
      [
        tx.transactionId,
        tx.type,
        tx.status,
        `"${(tx.description || "").replace(/"/g, '""')}"`,
        formatMoney(tx.amount),
        formatMoney(tx.fee),
        tx.createdAt.toISOString(),
      ].join(","),
    );

    await prisma.auditLog.create({
      data: {
        userId,
        action: "DATA_ACCESS",
        resourceType: "STATEMENT",
        resourceId: accountId,
        result: "SUCCESS",
        ipAddress: "",
        changes: JSON.stringify({ format: "CSV", rows: lines.length }),
      },
    });

    return [header, ...lines].join("\n");
  }

  static async emailStatement(
    userId: string,
    accountId: string,
  ): Promise<void> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, firstName: true },
    });

    if (!user) {
      throw new APIError(404, "NOT_FOUND", "User not found");
    }

    const csv = await this.getCsv(userId, accountId);

    await EmailService.send(
      user.email,
      "Your Argentum Vault statement export",
      `Hello ${user.firstName},\n\nYour requested statement CSV is included below.\n\n${csv.slice(0, 10000)}\n\nIf you need full data, download directly from Statements page.`,
    );

    await prisma.auditLog.create({
      data: {
        userId,
        action: "DATA_ACCESS",
        resourceType: "STATEMENT",
        resourceId: accountId,
        result: "SUCCESS",
        ipAddress: "",
        changes: JSON.stringify({ delivery: "EMAIL" }),
      },
    });
  }

  static async getPrintableHtml(
    userId: string,
    accountId: string,
  ): Promise<string> {
    const csv = await this.getCsv(userId, accountId);
    const rows = csv
      .split("\n")
      .slice(1)
      .map((line) => line.split(","));

    return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Argentum Statement ${accountId}</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 24px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #ddd; padding: 8px; font-size: 12px; }
    th { background: #f4f4f4; }
  </style>
</head>
<body>
  <h1>Account Statement</h1>
  <p>Account: ${accountId}</p>
  <table>
    <thead>
      <tr>
        <th>Transaction ID</th><th>Type</th><th>Status</th><th>Description</th><th>Amount</th><th>Fee</th><th>Date</th>
      </tr>
    </thead>
    <tbody>
      ${rows
        .map(
          (r) =>
            `<tr><td>${r[0] || ""}</td><td>${r[1] || ""}</td><td>${r[2] || ""}</td><td>${r[3] || ""}</td><td>${r[4] || ""}</td><td>${r[5] || ""}</td><td>${r[6] || ""}</td></tr>`,
        )
        .join("")}
    </tbody>
  </table>
</body>
</html>`;
  }
}
