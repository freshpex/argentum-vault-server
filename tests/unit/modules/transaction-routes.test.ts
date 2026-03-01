import {
  normalizeTransactionType,
  transferRailSchema,
} from "../../../src/modules/transactions/transaction.routes";

describe("normalizeTransactionType", () => {
  it("maps legacy wire aliases", () => {
    expect(normalizeTransactionType("WIRE")).toBe("WIRE_TRANSFER");
    expect(normalizeTransactionType("ACH")).toBe("WIRE_TRANSFER");
    expect(normalizeTransactionType("swift")).toBe("WIRE_TRANSFER");
  });

  it("keeps native prisma transaction types", () => {
    expect(normalizeTransactionType("TRANSFER")).toBe("TRANSFER");
    expect(normalizeTransactionType("bill_payment")).toBe("BILL_PAYMENT");
  });
});

describe("transferRailSchema", () => {
  it("accepts supported transfer rails", () => {
    expect(transferRailSchema.parse("INTERNAL")).toBe("INTERNAL");
    expect(transferRailSchema.parse("INTERNATIONAL")).toBe("INTERNATIONAL");
    expect(transferRailSchema.parse("CRYPTO")).toBe("CRYPTO");
    expect(transferRailSchema.parse("PAYPAL_DEPOSIT")).toBe("PAYPAL_DEPOSIT");
  });

  it("rejects unsupported transfer rails", () => {
    expect(() => transferRailSchema.parse("STRIPE")).toThrow();
    expect(() => transferRailSchema.parse("BANK" as any)).toThrow();
  });
});
