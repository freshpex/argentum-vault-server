-- CreateEnum
CREATE TYPE "AccountLifecycleStatus" AS ENUM ('ACTIVE', 'DORMANT', 'SUSPENDED');

-- AlterTable
ALTER TABLE "LoginAttempt" ADD COLUMN     "userAgent" VARCHAR(255);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "accountStatus" "AccountLifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "avatarKey" VARCHAR(255),
ADD COLUMN     "bankingAuthCodeExpiresAt" TIMESTAMP(3),
ADD COLUMN     "bankingAuthCodeHash" VARCHAR(255),
ADD COLUMN     "bankingAuthCodeLast4" VARCHAR(4),
ADD COLUMN     "bankingAuthCodeSetAt" TIMESTAMP(3),
ADD COLUMN     "transactionPinHash" VARCHAR(255),
ADD COLUMN     "transactionPinSetAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "User_accountStatus_idx" ON "User"("accountStatus");
