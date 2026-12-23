-- Fields for v0.15.0: full/partial fill-ups, inspection and insurance reminders,
-- delivery state per channel.
-- Purely additive and written by hand: Prisma would generate a rebuild of three
-- tables, but SQLite can add columns with a constant default in place.

-- AlterTable
ALTER TABLE "FuelEntry" ADD COLUMN "isFullTank" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "FuelEntry" ADD COLUMN "missedPrevious" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "InsurancePolicy" ADD COLUMN "reminderWeeksBefore" INTEGER NOT NULL DEFAULT 8;

-- AlterTable
ALTER TABLE "UserNotificationSettings" ADD COLUMN "eventInspectionDue" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "UserNotificationSettings" ADD COLUMN "eventInsuranceExpiring" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "UserNotificationSettings" ADD COLUMN "pushoverLastSentAt" DATETIME;
ALTER TABLE "UserNotificationSettings" ADD COLUMN "pushoverLastError" TEXT;
ALTER TABLE "UserNotificationSettings" ADD COLUMN "pushoverLastErrorAt" DATETIME;
ALTER TABLE "UserNotificationSettings" ADD COLUMN "telegramLastSentAt" DATETIME;
ALTER TABLE "UserNotificationSettings" ADD COLUMN "telegramLastError" TEXT;
ALTER TABLE "UserNotificationSettings" ADD COLUMN "telegramLastErrorAt" DATETIME;

-- AlterTable
ALTER TABLE "VehicleMaintenanceSchedule" ADD COLUMN "baselineOdometerKm" INTEGER;
-- The odometer at creation was never kept, so existing schedules count from now.
UPDATE "VehicleMaintenanceSchedule" SET "baselineOdometerKm" = (
    SELECT "currentOdometerKm" FROM "Vehicle" WHERE "Vehicle"."id" = "VehicleMaintenanceSchedule"."vehicleId"
);

-- CreateTable
CREATE TABLE "ReminderDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "inspectionId" TEXT,
    "insurancePolicyId" TEXT,
    "dueAt" DATETIME NOT NULL,
    "sentAt" DATETIME NOT NULL,
    CONSTRAINT "ReminderDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ReminderDelivery_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "VehicleInspection" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ReminderDelivery_insurancePolicyId_fkey" FOREIGN KEY ("insurancePolicyId") REFERENCES "InsurancePolicy" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ReminderDelivery_inspectionId_idx" ON "ReminderDelivery"("inspectionId");

-- CreateIndex
CREATE INDEX "ReminderDelivery_insurancePolicyId_idx" ON "ReminderDelivery"("insurancePolicyId");

-- CreateIndex
CREATE UNIQUE INDEX "ReminderDelivery_userId_inspectionId_key" ON "ReminderDelivery"("userId", "inspectionId");

-- CreateIndex
CREATE UNIQUE INDEX "ReminderDelivery_userId_insurancePolicyId_key" ON "ReminderDelivery"("userId", "insurancePolicyId");
