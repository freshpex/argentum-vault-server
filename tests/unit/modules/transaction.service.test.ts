import { TransactionService } from "@modules/transactions/transaction.service";
import { APIError } from "@middlewares/errorHandler";
import { FraudService } from "@modules/fraud/fraud.service";

jest.mock("@config/database", () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
  },
}));

jest.mock("@modules/fraud/fraud.service", () => ({
  FraudService: {
    analyzeTransaction: jest.fn(),
  },
}));

jest.mock("@utils/logger", () => ({
  logger: {
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

const prisma = require("@config/database").default;

describe("TransactionService.createTransaction", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("blocks transfers from frozen accounts with a clear customer-care message", async () => {
    prisma.$transaction.mockImplementation(async (fn: any) =>
      fn({
        account: {
          findUnique: jest.fn().mockResolvedValue({
            id: "acc-frozen",
            userId: "user-1",
            status: "FROZEN",
            currency: "USD",
          }),
        },
        beneficiary: {
          findUnique: jest.fn(),
        },
      }),
    );

    (FraudService.analyzeTransaction as jest.Mock).mockResolvedValue({
      action: "ALLOW",
    });

    await expect(
      TransactionService.createTransaction(
        {
          fromAccountId: "acc-frozen",
          toAccountId: "acc-2",
          type: "TRANSFER",
          amount: BigInt(1000),
          description: "Test transfer",
          railType: "INTERNAL",
        },
        "user-1",
      ),
    ).rejects.toMatchObject<Partial<APIError>>({
      statusCode: 403,
      code: "ACCOUNT_FROZEN",
      message:
        "ACCOUNT FROZEN, YOU ARE UNABLE TO MAKE TRANSFER, CONTACT THE CUSTOMER CARE IN THE LIVE CHAT.",
    });

    expect(FraudService.analyzeTransaction).not.toHaveBeenCalled();
  });
});
