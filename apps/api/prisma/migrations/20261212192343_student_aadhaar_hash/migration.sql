-- AlterTable
ALTER TABLE "students" ADD COLUMN     "aadhaar_hash" CHAR(64);

-- CreateIndex
CREATE INDEX "students_aadhaar_hash_idx" ON "students"("aadhaar_hash");

-- Hand-written: one Aadhaar number per VERIFIED student. Pending (unverified) sign-ups may repeat it,
-- so an abandoned registration never blocks the real owner.
CREATE UNIQUE INDEX "students_aadhaar_hash_verified_key"
  ON "students" ("aadhaar_hash")
  WHERE "reg_no" IS NOT NULL;
