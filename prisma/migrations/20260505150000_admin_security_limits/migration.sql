-- Admin security and usage limits
ALTER TABLE "User"
  ADD COLUMN "isBlocked" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "blockedAt" TIMESTAMP(3),
  ADD COLUMN "blockedReason" TEXT,
  ADD COLUMN "dailyTransactionLimit" BIGINT NOT NULL DEFAULT 100000000,
  ADD COLUMN "monthlyTransactionLimit" BIGINT NOT NULL DEFAULT 500000000;

CREATE INDEX "User_isBlocked_idx" ON "User"("isBlocked");
