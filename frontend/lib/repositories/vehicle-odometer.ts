import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type PrismaLike = PrismaClient | Prisma.TransactionClient;

/**
 * Highest reading entered anywhere for a vehicle (log, fill-up, service,
 * expense), optionally only up to and including the calendar day `until`.
 */
export async function highestKnownOdometer(
  client: PrismaLike,
  vehicleId: string,
  until?: Date,
): Promise<number | null> {
  const range = until && { lt: new Date(until.getTime() + 86_400_000) };
  const _max = { odometerKm: true } as const;
  const results = [
    await client.odometerLog.aggregate({ where: { vehicleId, recordedAt: range }, _max }),
    await client.fuelEntry.aggregate({ where: { vehicleId, filledAt: range }, _max }),
    await client.maintenanceRecord.aggregate({ where: { vehicleId, performedAt: range }, _max }),
    await client.expense.aggregate({ where: { vehicleId, occurredAt: range }, _max }),
  ];
  const readings = results.flatMap((r) => r._max.odometerKm ?? []);
  return readings.length > 0 ? Math.max(...readings) : null;
}

/** Moves the vehicle's current odometer forward, never back. */
export async function raiseOdometer(
  client: PrismaLike,
  vehicleId: string,
  odometerKm: number | null | undefined,
): Promise<void> {
  if (odometerKm == null) return;
  await client.vehicle.updateMany({
    where: { id: vehicleId, currentOdometerKm: { lt: odometerKm } },
    data: { currentOdometerKm: odometerKm },
  });
}

/**
 * Call after deleting or correcting a reading. If the vehicle's current
 * odometer came from it, fall back to the highest reading that is left, so a
 * deleted typo does not stay on the car. Without any reading nothing changes.
 */
export async function dropOdometerReading(
  client: PrismaLike,
  vehicleId: string,
  removedKm: number | null,
): Promise<void> {
  if (removedKm == null) return;
  const vehicle = await client.vehicle.findUnique({
    where: { id: vehicleId },
    select: { currentOdometerKm: true },
  });
  if (vehicle?.currentOdometerKm !== removedKm) return;

  const starts = await client.vehicleMaintenanceSchedule.aggregate({
    where: { vehicleId, baselineOdometerKm: { gt: 0, lt: removedKm } },
    _max: { baselineOdometerKm: true },
  });
  const known = await highestKnownOdometer(client, vehicleId);
  const next = Math.max(known ?? 0, starts._max.baselineOdometerKm ?? 0);
  if (next === 0 || next >= removedKm) return;

  await client.vehicle.update({
    where: { id: vehicleId },
    data: { currentOdometerKm: next },
  });
  await client.vehicleMaintenanceSchedule.updateMany({
    where: { vehicleId, baselineOdometerKm: removedKm },
    data: { baselineOdometerKm: next },
  });
}

/** Every dated reading of the given vehicles, from wherever it was entered. */
export async function listOdometerReadings(vehicleIds: string[]) {
  const where = { vehicleId: { in: vehicleIds }, odometerKm: { not: null } };
  const [logs, fuel, services, expenses] = await Promise.all([
    prisma.odometerLog.findMany({
      where: { vehicleId: where.vehicleId },
      select: { vehicleId: true, recordedAt: true, odometerKm: true },
    }),
    prisma.fuelEntry.findMany({ where, select: { vehicleId: true, filledAt: true, odometerKm: true } }),
    prisma.maintenanceRecord.findMany({
      where,
      select: { vehicleId: true, performedAt: true, odometerKm: true },
    }),
    prisma.expense.findMany({ where, select: { vehicleId: true, occurredAt: true, odometerKm: true } }),
  ]);
  const reading = (vehicleId: string, date: Date, odometerKm: number | null) => ({
    vehicleId,
    day: date.toISOString().slice(0, 10),
    odometerKm: odometerKm ?? 0,
  });
  return [
    ...logs.map((r) => reading(r.vehicleId, r.recordedAt, r.odometerKm)),
    ...fuel.map((r) => reading(r.vehicleId, r.filledAt, r.odometerKm)),
    ...services.map((r) => reading(r.vehicleId, r.performedAt, r.odometerKm)),
    ...expenses.map((r) => reading(r.vehicleId, r.occurredAt, r.odometerKm)),
  ];
}
