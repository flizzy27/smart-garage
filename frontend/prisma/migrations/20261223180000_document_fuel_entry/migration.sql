-- Receipts for fill-ups. Additive and written by hand: Prisma would rebuild the
-- table, but SQLite can add a nullable foreign key in place.
ALTER TABLE "Document" ADD COLUMN "fuelEntryId" TEXT REFERENCES "FuelEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Document_fuelEntryId_idx" ON "Document"("fuelEntryId");
CREATE INDEX "Document_maintenanceRecordId_idx" ON "Document"("maintenanceRecordId");
