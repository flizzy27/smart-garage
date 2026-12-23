import { prisma } from "@/lib/prisma";
import { vehicleAccessWhere, vehicleEditWhere } from "@/lib/vehicles/access";

export type SerializedFuelEntry = {
  id: string;
  vehicleId: string;
  vehicleName: string | null;
  filledAt: string;
  odometerKm: number | null;
  liters: number | null;
  totalCostCents: number;
  currency: string;
  stationName: string | null;
  note: string | null;
  isFullTank: boolean;
  missedPrevious: boolean;
};

const fuelInclude = {
  vehicle: {
    select: {
      id: true,
      make: true,
      model: true,
      licensePlate: true,
      ownerUserId: true,
    },
  },
} as const;

type FuelRow = Awaited<
  ReturnType<typeof prisma.fuelEntry.findMany<{ include: typeof fuelInclude }>>
>[number];

function vehicleLabel(vehicle: FuelRow["vehicle"]): string | null {
  const name = [vehicle.make, vehicle.model].filter(Boolean).join(" ");
  return name || vehicle.licensePlate || null;
}

export function serializeFuelEntry(entry: FuelRow): SerializedFuelEntry {
  return {
    id: entry.id,
    vehicleId: entry.vehicleId,
    vehicleName: vehicleLabel(entry.vehicle),
    filledAt: entry.filledAt.toISOString(),
    odometerKm: entry.odometerKm,
    liters: entry.liters,
    totalCostCents: Number(entry.totalCostCents),
    currency: entry.currency,
    stationName: entry.stationName,
    note: entry.note,
    isFullTank: entry.isFullTank,
    missedPrevious: entry.missedPrevious,
  };
}

export async function listFuelEntriesForOwner(
  userId: string,
  vehicleId?: string,
) {
  return prisma.fuelEntry.findMany({
    where: {
      vehicle: vehicleAccessWhere(userId),
      ...(vehicleId ? { vehicleId } : {}),
    },
    include: fuelInclude,
    orderBy: [{ filledAt: "desc" }, { odometerKm: "desc" }, { createdAt: "desc" }],
  });
}

type FuelEntryInput = {
  vehicleId: string;
  filledAt: Date;
  odometerKm?: number | null;
  liters?: number | null;
  totalCostCents: bigint;
  stationName?: string | null;
  note?: string | null;
  isFullTank?: boolean;
  missedPrevious?: boolean;
};

function fuelEntryData(input: FuelEntryInput) {
  return {
    vehicleId: input.vehicleId,
    filledAt: input.filledAt,
    odometerKm: input.odometerKm ?? null,
    liters: input.liters ?? null,
    totalCostCents: input.totalCostCents,
    stationName: input.stationName?.trim() || null,
    note: input.note?.trim() || null,
    isFullTank: input.isFullTank ?? true,
    missedPrevious: input.missedPrevious ?? false,
  };
}

export async function createFuelEntryRecord(
  input: FuelEntryInput & { currency: string; createdByUserId: string },
) {
  return prisma.fuelEntry.create({
    data: {
      ...fuelEntryData(input),
      currency: input.currency,
      createdByUserId: input.createdByUserId,
    },
    include: fuelInclude,
  });
}

/** Keeps the currency: the amount was paid in it. */
export async function updateFuelEntryRecord(entryId: string, input: FuelEntryInput) {
  return prisma.fuelEntry.update({ where: { id: entryId }, data: fuelEntryData(input) });
}

export async function findFuelEntryForOwner(entryId: string, userId: string) {
  return prisma.fuelEntry.findFirst({
    where: { id: entryId, vehicle: vehicleEditWhere(userId) },
  });
}

export async function deleteFuelEntryRecord(entryId: string, userId: string) {
  const entry = await findFuelEntryForOwner(entryId, userId);
  if (!entry) return null;
  return prisma.fuelEntry.delete({ where: { id: entryId } });
}

export async function countFuelEntriesForVehicle(vehicleId: string) {
  return prisma.fuelEntry.count({ where: { vehicleId } });
}
