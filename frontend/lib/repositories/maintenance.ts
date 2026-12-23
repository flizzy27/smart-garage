import type {
  MaintenanceCategory,
  MaintenanceDueStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import type { Locale } from "@/lib/i18n/routing";
import {
  computeNextDue,
  dueState,
  pickLastService,
  DEFAULT_MAINTENANCE_THRESHOLDS,
  type MaintenanceThresholds,
} from "@/lib/maintenance/scheduler";
import { scheduleDisplayName } from "@/lib/maintenance/display";
import { highestKnownOdometer } from "@/lib/repositories/vehicle-odometer";
import { getMaintenanceThresholds } from "@/lib/repositories/preferences";
import { prisma } from "@/lib/prisma";
import { vehicleAccessWhere } from "@/lib/vehicles/access";

const scheduleInclude = {
  template: true,
  vehicle: {
    select: {
      id: true,
      make: true,
      model: true,
      licensePlate: true,
      currentOdometerKm: true,
      ownerUserId: true,
    },
  },
} satisfies Prisma.VehicleMaintenanceScheduleInclude;

export async function listMaintenanceTemplates() {
  return prisma.maintenanceTemplate.findMany({
    where: { isSystem: true },
    orderBy: [{ sortOrder: "asc" }, { nameEn: "asc" }],
  });
}

export async function listSchedulesForOwner(userId: string) {
  return prisma.vehicleMaintenanceSchedule.findMany({
    where: {
      isActive: true,
      vehicle: vehicleAccessWhere(userId),
    },
    include: scheduleInclude,
    orderBy: [{ dueStatus: "desc" }, { nextDueAt: "asc" }],
  });
}

/** `vehicle` is the access rule: `vehicleAccessWhere` or `vehicleEditWhere`. */
export async function findScheduleById(scheduleId: string, vehicle: Prisma.VehicleWhereInput) {
  return prisma.vehicleMaintenanceSchedule.findFirst({
    where: {
      id: scheduleId,
      vehicle,
    },
    include: scheduleInclude,
  });
}

/**
 * Prisma client or an interactive-transaction client. Both expose the model
 * delegates we need, so callers can recompute a schedule either standalone or
 * atomically inside a `$transaction`.
 */
type PrismaLike = PrismaClient | Prisma.TransactionClient;

/**
 * Recomputes a schedule's cached "last service" + due status from its actual
 * maintenance history. The history (`MaintenanceRecord`) is the single source
 * of truth: the last service is the record with the highest odometer, then the
 * latest date, then a stable tie-breaker (see `pickLastService`) — never the
 * most recently *inserted* row. This is what keeps back-dated services from
 * overwriting a newer one.
 *
 * The schedule's own `lastPerformedAt`/`lastOdometerKm` columns are treated as
 * a derived cache and are only used as a fallback baseline when no records
 * exist yet (e.g. a rough estimate captured during setup).
 *
 * Without any known service the schedule counts from its own start
 * (`createdAt`, `baselineOdometerKm`). This is the only place that decides on
 * the deadline; readers use the stored `nextDueAt`/`nextDueOdometerKm`.
 */
export async function refreshScheduleDueStatus(
  client: PrismaLike,
  scheduleId: string,
  thresholds: MaintenanceThresholds = DEFAULT_MAINTENANCE_THRESHOLDS,
): Promise<void> {
  const schedule = await client.vehicleMaintenanceSchedule.findUnique({
    where: { id: scheduleId },
    include: { vehicle: { select: { currentOdometerKm: true } } },
  });
  if (!schedule) return;

  const records = await client.maintenanceRecord.findMany({
    where: { scheduleId },
    select: { id: true, performedAt: true, odometerKm: true, createdAt: true },
  });

  const lastRecord = pickLastService(records);

  const baseline = lastRecord
    ? { performedAt: lastRecord.performedAt, odometerKm: lastRecord.odometerKm }
    : {
        performedAt: schedule.lastPerformedAt,
        odometerKm: schedule.lastOdometerKm,
      };

  // 0 means the odometer was not entered yet; start at the first real reading.
  const startKm = schedule.baselineOdometerKm || schedule.vehicle.currentOdometerKm;
  const baseKm =
    baseline.odometerKm ??
    (baseline.performedAt
      ? await highestKnownOdometer(client, schedule.vehicleId, baseline.performedAt)
      : null) ??
    startKm;

  const computed = computeNextDue(
    {
      intervalKm: schedule.intervalKm,
      intervalMonths: schedule.intervalMonths,
    },
    { performedAt: baseline.performedAt ?? schedule.createdAt, odometerKm: baseKm },
    schedule.vehicle.currentOdometerKm,
    new Date(),
    thresholds,
  );

  await client.vehicleMaintenanceSchedule.update({
    where: { id: scheduleId },
    data: {
      lastPerformedAt: baseline.performedAt,
      lastOdometerKm: baseline.odometerKm,
      baselineOdometerKm: startKm,
      nextDueAt: computed.nextDueAt,
      nextDueOdometerKm: computed.nextDueOdometerKm,
      dueStatus: computed.dueStatus,
    },
  });
}

/**
 * Refreshes every schedule of one owner. After a change by an editor pass the
 * vehicle's owner, whose thresholds decide on the stored status.
 */
export async function refreshAllScheduleDueStatuses(
  ownerUserId: string,
  thresholds?: MaintenanceThresholds,
) {
  const effectiveThresholds =
    thresholds ?? (await getMaintenanceThresholds(ownerUserId));
  const schedules = await prisma.vehicleMaintenanceSchedule.findMany({
    where: {
      isActive: true,
      vehicle: { ownerUserId, deletedAt: null },
    },
    select: { id: true },
  });

  for (const schedule of schedules) {
    await refreshScheduleDueStatus(prisma, schedule.id, effectiveThresholds);
  }
}

export type SerializedSchedule = {
  id: string;
  vehicleId: string;
  vehicleName: string;
  name: string;
  category: MaintenanceCategory;
  intervalKm: number | null;
  intervalMonths: number | null;
  lastPerformedAt: string | null;
  lastOdometerKm: number | null;
  nextDueAt: string | null;
  nextDueOdometerKm: number | null;
  estimatedCostCents: number | null;
  currency: string;
  dueStatus: MaintenanceDueStatus;
  dueInDays: number | null;
  dueInKm: number | null;
  notes: string | null;
  isCustom: boolean;
  templateSlug: string | null;
  templateId: string | null;
  vehicleOdometerKm: number;
};

export function serializeSchedule(
  schedule: Prisma.VehicleMaintenanceScheduleGetPayload<{ include: typeof scheduleInclude }>,
  locale: Locale,
  thresholds: MaintenanceThresholds = DEFAULT_MAINTENANCE_THRESHOLDS,
): SerializedSchedule {
  const computed = dueState(
    schedule.nextDueAt,
    schedule.nextDueOdometerKm,
    schedule.vehicle.currentOdometerKm,
    new Date(),
    thresholds,
  );

  const vehicleName = [schedule.vehicle.make, schedule.vehicle.model]
    .filter(Boolean)
    .join(" ");

  return {
    id: schedule.id,
    vehicleId: schedule.vehicleId,
    vehicleName: vehicleName || schedule.vehicle.licensePlate || "Vehicle",
    name: scheduleDisplayName(schedule, locale),
    category: schedule.category,
    intervalKm: schedule.intervalKm,
    intervalMonths: schedule.intervalMonths,
    lastPerformedAt: schedule.lastPerformedAt?.toISOString() ?? null,
    lastOdometerKm: schedule.lastOdometerKm,
    nextDueAt: schedule.nextDueAt?.toISOString() ?? null,
    nextDueOdometerKm: schedule.nextDueOdometerKm,
    estimatedCostCents: schedule.estimatedCostCents
      ? Number(schedule.estimatedCostCents)
      : null,
    currency: schedule.currency,
    dueStatus: computed.dueStatus,
    dueInDays: computed.dueInDays,
    dueInKm: computed.dueInKm,
    notes: schedule.notes,
    isCustom: !schedule.templateId,
    templateSlug: schedule.template?.slug ?? null,
    templateId: schedule.templateId,
    vehicleOdometerKm: schedule.vehicle.currentOdometerKm,
  };
}

export async function getUpcomingSchedulesForOwner(
  ownerUserId: string,
  locale: Locale,
  limit = 10,
  vehicle: Prisma.VehicleWhereInput = { ownerUserId, deletedAt: null },
) {
  const thresholds = await getMaintenanceThresholds(ownerUserId);
  await refreshAllScheduleDueStatuses(ownerUserId, thresholds);

  const schedules = await prisma.vehicleMaintenanceSchedule.findMany({
    where: {
      isActive: true,
      vehicle,
    },
    include: scheduleInclude,
  });

  return schedules
    .map((schedule) => serializeSchedule(schedule, locale, thresholds))
    // Not the stored status: for a shared vehicle it follows the owner's thresholds.
    .filter((schedule) => schedule.dueStatus !== "OK")
    .sort((a, b) => {
      const statusOrder = { OVERDUE: 0, DUE_SOON: 1, OK: 2 };
      const diff = statusOrder[a.dueStatus] - statusOrder[b.dueStatus];
      if (diff !== 0) return diff;
      return (a.dueInDays ?? 9999) - (b.dueInDays ?? 9999);
    })
    .slice(0, limit);
}

export async function countDueSchedulesForOwner(ownerUserId: string) {
  await refreshAllScheduleDueStatuses(ownerUserId);
  return prisma.vehicleMaintenanceSchedule.count({
    where: {
      isActive: true,
      dueStatus: { in: ["DUE_SOON", "OVERDUE"] },
      vehicle: { ownerUserId, deletedAt: null },
    },
  });
}
