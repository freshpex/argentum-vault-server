/*
  Warnings:

  - You are about to alter the column `reviewNotes` on the `FraudDetectionLog` table. The data in that column could be lost. The data in that column will be cast from `Text` to `VarChar(255)`.
  - You are about to alter the column `transactionId` on the `LedgerEntry` table. The data in that column could be lost. The data in that column will be cast from `Text` to `VarChar(255)`.

*/
-- DropForeignKey
ALTER TABLE "LedgerEntry" DROP CONSTRAINT "LedgerEntry_transactionId_fkey";

-- AlterTable
ALTER TABLE "FraudDetectionLog" ALTER COLUMN "reviewNotes" SET DATA TYPE VARCHAR(255);

-- AlterTable
ALTER TABLE "LedgerEntry" ALTER COLUMN "transactionId" SET DATA TYPE VARCHAR(255);

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;
