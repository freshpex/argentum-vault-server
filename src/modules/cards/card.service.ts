import prisma from "@config/database";
import { APIError } from "@middlewares/errorHandler";
import { CardStatus, CardType } from "@prisma/client";

const generateCardNumber = () => {
  const bins = ["453981", "527401"];
  const prefix = bins[Math.floor(Math.random() * bins.length)] as string;
  const rest = Array.from({ length: 10 }, () =>
    Math.floor(Math.random() * 10),
  ).join("");
  return `${prefix}${rest}`;
};

const generateCvv = () => String(100 + Math.floor(Math.random() * 900));

export class CardService {
  static async requestCard(
    userId: string,
    payload: { accountId: string; type: CardType; isVirtual?: boolean },
  ) {
    const account = await prisma.account.findFirst({
      where: { id: payload.accountId, userId },
      include: { user: true },
    });

    if (!account) {
      throw new APIError(404, "ACCOUNT_NOT_FOUND", "Account not found");
    }

    const now = new Date();
    const expires = new Date(now);
    expires.setFullYear(expires.getFullYear() + 4);

    const mm = String(expires.getMonth() + 1).padStart(2, "0");
    const yy = String(expires.getFullYear()).slice(-2);

    const card = await prisma.card.create({
      data: {
        accountId: account.id,
        type: payload.type,
        status: "ACTIVE",
        cardNumber: generateCardNumber(),
        cvv: generateCvv(),
        expiryDate: `${mm}/${yy}`,
        cardHolderName:
          `${account.user.firstName} ${account.user.lastName}`.toUpperCase(),
        expiresAt: expires,
        isVirtual: Boolean(payload.isVirtual),
      },
      include: {
        account: {
          select: { id: true, type: true, accountNumber: true, currency: true },
        },
      },
    });

    return this.maskSensitive(card);
  }

  static async getMyCards(userId: string) {
    const cards = await prisma.card.findMany({
      where: { account: { userId } },
      include: {
        account: {
          select: { id: true, type: true, accountNumber: true, currency: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return cards.map((card) => this.maskSensitive(card));
  }

  static async updateCardSettings(
    userId: string,
    cardId: string,
    payload: {
      status?: CardStatus;
      dailyLimit?: number;
      monthlyLimit?: number;
    },
  ) {
    const existing = await prisma.card.findFirst({
      where: { id: cardId, account: { userId } },
    });
    if (!existing) {
      throw new APIError(404, "CARD_NOT_FOUND", "Card not found");
    }

    const updated = await prisma.card.update({
      where: { id: cardId },
      data: {
        ...(payload.status ? { status: payload.status } : {}),
        ...(typeof payload.dailyLimit === "number"
          ? { dailyLimit: BigInt(Math.round(payload.dailyLimit)) }
          : {}),
        ...(typeof payload.monthlyLimit === "number"
          ? { monthlyLimit: BigInt(Math.round(payload.monthlyLimit)) }
          : {}),
      },
      include: {
        account: {
          select: { id: true, type: true, accountNumber: true, currency: true },
        },
      },
    });

    return this.maskSensitive(updated);
  }

  private static maskSensitive(card: any) {
    return {
      ...card,
      cardNumber: `**** **** **** ${String(card.cardNumber).slice(-4)}`,
      cvv: "***",
      dailyLimit: Number(card.dailyLimit),
      monthlyLimit: Number(card.monthlyLimit),
    };
  }
}
