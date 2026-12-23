import { getCurrentUserId } from "@/lib/auth/current-user";
import {
  createFuelEntryRecord,
  deleteFuelEntryRecord,
  findFuelEntryForOwner,
  listFuelEntriesForOwner,
  serializeFuelEntry,
  updateFuelEntryRecord,
  type SerializedFuelEntry,
} from "@/lib/repositories/fuel";
import { moveFuelReceipts } from "@/lib/repositories/documents";
import { prisma } from "@/lib/prisma";
import { dropOdometerReading, raiseOdometer } from "@/lib/repositories/vehicle-odometer";
import { findEditableVehicle } from "@/lib/vehicles/access";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import type { CreateFuelEntryInput } from "@/lib/validations/fuel";

export async function getFuelPageData(
  vehicleId?: string,
): Promise<{ entries: SerializedFuelEntry[] }> {
  const ownerUserId = await getCurrentUserId();
  const rows = await listFuelEntriesForOwner(ownerUserId, vehicleId);
  return { entries: rows.map(serializeFuelEntry) };
}

export async function createFuelEntry(input: CreateFuelEntryInput) {
  const ownerUserId = await getCurrentUserId();
  const vehicle = await findEditableVehicle(ownerUserId, input.vehicleId);
  if (!vehicle) throw new Error("VEHICLE_NOT_FOUND");
  const preferences = await findPreferencesForUser(ownerUserId);

  const entry = await createFuelEntryRecord({
    vehicleId: input.vehicleId,
    filledAt: new Date(input.filledAt),
    odometerKm: input.odometerKm,
    liters: input.liters,
    totalCostCents: BigInt(input.totalCostCents ?? 0),
    currency: input.currency ?? preferences.currency,
    stationName: input.stationName,
    note: input.note,
    isFullTank: input.isFullTank,
    missedPrevious: input.missedPrevious,
    createdByUserId: ownerUserId,
  });

  await raiseOdometer(prisma, input.vehicleId, input.odometerKm);

  return entry.id;
}

export async function updateFuelEntry(entryId: string, input: CreateFuelEntryInput) {
  const ownerUserId = await getCurrentUserId();
  const entry = await findFuelEntryForOwner(entryId, ownerUserId);
  if (!entry) throw new Error("FUEL_ENTRY_NOT_FOUND");
  const target = await findEditableVehicle(ownerUserId, input.vehicleId);
  if (!target) throw new Error("VEHICLE_NOT_FOUND");

  await updateFuelEntryRecord(entryId, {
    ...input,
    filledAt: new Date(input.filledAt),
    totalCostCents: BigInt(input.totalCostCents ?? 0),
  });
  if (entry.vehicleId !== target.id) {
    await moveFuelReceipts(entryId, target.id, target.ownerUserId);
  }

  if (entry.vehicleId !== input.vehicleId || entry.odometerKm !== (input.odometerKm ?? null)) {
    await dropOdometerReading(prisma, entry);
    await raiseOdometer(prisma, input.vehicleId, input.odometerKm);
  }
}

export async function deleteFuelEntry(entryId: string) {
  const ownerUserId = await getCurrentUserId();
  const deleted = await deleteFuelEntryRecord(entryId, ownerUserId);
  if (!deleted) throw new Error("FUEL_ENTRY_NOT_FOUND");
  await dropOdometerReading(prisma, deleted);
}
