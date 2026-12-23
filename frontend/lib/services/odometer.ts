import { getCurrentUserId } from "@/lib/auth/current-user";
import {
  computeOdometerAnalytics,
  type OdometerAnalytics,
} from "@/lib/fuel/odometer-analytics";
import {
  createOdometerLogEntry,
  deleteOdometerLogEntry,
  listOdometerLogsForOwner,
  type SerializedOdometerLog,
} from "@/lib/repositories/odometer";
import { dropOdometerReading, raiseOdometer } from "@/lib/repositories/vehicle-odometer";
import { listAccessibleVehicles } from "@/lib/repositories/vehicles";
import { resolveVehicleAccess } from "@/lib/vehicles/access";
import { prisma } from "@/lib/prisma";
import { MAX_ODOMETER_KM } from "@/lib/validations/odometer";

export type OdometerPageData = {
  logs: SerializedOdometerLog[];
  analytics: OdometerAnalytics;
  vehicles: { id: string; label: string; currentKm: number }[];
};

export async function getOdometerPageData(
  vehicleId?: string,
): Promise<OdometerPageData> {
  const userId = await getCurrentUserId();
  const [logs, vehicles] = await Promise.all([
    listOdometerLogsForOwner(userId, vehicleId),
    listAccessibleVehicles(userId),
  ]);

  return {
    logs,
    analytics: computeOdometerAnalytics(logs),
    vehicles: vehicles.map((vehicle) => ({
      id: vehicle.id,
      currentKm: vehicle.currentOdometerKm,
      label:
        [vehicle.make, vehicle.model].filter(Boolean).join(" ") ||
        vehicle.licensePlate ||
        vehicle.id,
    })),
  };
}

/**
 * Records a reading and, when it is the newest one, moves the vehicle's current
 * odometer forward. Back-dated or lower readings are still stored (they belong
 * in the history) but must never pull the current reading down — the same rule
 * the maintenance history follows.
 */
export async function logOdometerReading(input: {
  vehicleId: string;
  odometerKm: number;
  recordedAt?: Date;
  note?: string | null;
}) {
  const userId = await getCurrentUserId();
  const access = await resolveVehicleAccess(userId, input.vehicleId);
  if (!access?.canEdit) throw new Error("VEHICLE_NOT_FOUND");

  if (!Number.isFinite(input.odometerKm) || input.odometerKm < 0 || input.odometerKm > MAX_ODOMETER_KM) {
    throw new Error("ODOMETER_INVALID");
  }

  const odometerKm = Math.round(input.odometerKm);

  await createOdometerLogEntry({
    vehicleId: input.vehicleId,
    userId,
    odometerKm,
    recordedAt: input.recordedAt,
    note: input.note ?? null,
  });

  await raiseOdometer(prisma, input.vehicleId, odometerKm);
}

export async function deleteOdometerReading(logId: string) {
  const userId = await getCurrentUserId();
  const deleted = await deleteOdometerLogEntry(logId, userId);
  if (!deleted) throw new Error("ODOMETER_LOG_NOT_FOUND");
  await dropOdometerReading(prisma, deleted.vehicleId, deleted.odometerKm);
}
