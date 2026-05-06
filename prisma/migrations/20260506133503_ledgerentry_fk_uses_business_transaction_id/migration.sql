/*
  Warnings:

  - A unique constraint covering the columns `[ledgerId]` on the table `LedgerEntry` will be added. If there are existing duplicate values, this will fail.
  - Made the column `ledgerId` on table `LedgerEntry` required. This step will fail if there are existing NULL values in that column.

*/
-- DropForeignKey
ALTER TABLE "LedgerEntry" DROP CONSTRAINT "LedgerEntry_transactionId_fkey";

-- AlterTable
ALTER TABLE "LedgerEntry" ALTER COLUMN "ledgerId" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_ledgerId_key" ON "LedgerEntry"("ledgerId");

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("transactionId") ON DELETE CASCADE ON UPDATE CASCADE;
