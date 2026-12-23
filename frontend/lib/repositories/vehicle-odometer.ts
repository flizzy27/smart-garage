import type { Prisma, PrismaClient } from "@prisma/client";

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
