-- DropIndex
DROP INDEX "LedgerEntry_ledgerId_key";

-- AlterTable
ALTER TABLE "LedgerEntry" ALTER COLUMN "ledgerId" DROP NOT NULL;
