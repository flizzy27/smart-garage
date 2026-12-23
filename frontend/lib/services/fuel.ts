import { getCurrentUserId } from "@/lib/auth/current-user";
import {
  createFuelEntryRecord,
  deleteFuelEntryRecord,
  listFuelEntriesForOwner,
  serializeFuelEntry,
  type SerializedFuelEntry,
} from "@/lib/repositories/fuel";
import { prisma } from "@/lib/prisma";
import { dropOdometerReading } from "@/lib/repositories/vehicle-odometer";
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
    createdByUserId: ownerUserId,
  });

  if (input.odometerKm != null && input.odometerKm > vehicle.currentOdometerKm) {
    await prisma.vehicle.update({
      where: { id: input.vehicleId },
      data: { currentOdometerKm: input.odometerKm },
    });
  }

  return entry.id;
}

export async function deleteFuelEntry(entryId: string) {
  const ownerUserId = await getCurrentUserId();
  const deleted = await deleteFuelEntryRecord(entryId, ownerUserId);
  if (!deleted) throw new Error("FUEL_ENTRY_NOT_FOUND");
  await dropOdometerReading(prisma, deleted.vehicleId, deleted.odometerKm);
}
