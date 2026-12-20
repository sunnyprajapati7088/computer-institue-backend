-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "audience" VARCHAR(8),
ADD COLUMN     "batch_id" UUID,
ADD COLUMN     "sent_by" UUID;

-- CreateIndex
CREATE INDEX "notifications_batch_id_idx" ON "notifications"("batch_id");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_sent_by_fkey" FOREIGN KEY ("sent_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written: only the two admin audiences.
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_audience_check" CHECK ("audience" IS NULL OR "audience" IN ('ALL', 'STUDENT'));
