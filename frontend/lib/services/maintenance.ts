import type { MaintenanceCategory, Prisma } from "@prisma/client";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { computeNextDue } from "@/lib/maintenance/scheduler";
import { MAINTENANCE_TEMPLATE_SEEDS } from "@/lib/maintenance/templates-data";
import {
  findScheduleById,
  listMaintenanceTemplates,
  listSchedulesForOwner,
  listSchedulesForVehicle,
  refreshScheduleDueStatus,
  serializeSchedule,
  getUpcomingSchedulesForOwner,
  countDueSchedulesForOwner,
  refreshAllScheduleDueStatuses,
} from "@/lib/repositories/maintenance";
import {
  deleteMaintenanceRecord as deleteMaintenanceRecordRow,
  findRecordForOwner,
  listAllRecordsForOwner,
  listRecordsForSchedule,
  type HistoryFilters,
} from "@/lib/repositories/maintenance-records";
import {
  clearScheduleDefaults,
  createRecordItems,
  listDefaultsForSchedule,
  replaceRecordItems,
  replaceScheduleDefaults,
} from "@/lib/repositories/maintenance-items";
import {
  findPreferencesForUser,
  getMaintenanceThresholds,
} from "@/lib/repositories/preferences";
import type { Locale } from "@/lib/i18n/routing";
import type {
  CreateScheduleInput,
  LogMaintenanceInput,
  SaveScheduleDefaultsInput,
  SetupWarningInput,
  UpdateMaintenanceRecordInput,
  UpdateScheduleInput,
} from "@/lib/validations/maintenance";
import { dropBlankItems, type MaintenanceItemInput } from "@/lib/validations/maintenance-items";
import {
  circaLastPerformedDate,
  estimateLastService,
} from "@/lib/maintenance/setup-estimate";
import { prisma } from "@/lib/prisma";
import { todayIsoDate } from "@/lib/regional/date";
import { dropOdometerReading } from "@/lib/repositories/vehicle-odometer";
import type { SerializedMaintenanceRecord } from "@/lib/repositories/maintenance-records";

export async function getMaintenancePageData(locale: Locale) {
  const ownerUserId = await getCurrentUserId();
  const thresholds = await getMaintenanceThresholds(ownerUserId);
  await refreshAllScheduleDueStatuses(ownerUserId, thresholds);
  const [templates, schedules] = await Promise.all([
    listMaintenanceTemplates(),
    listSchedulesForOwner(ownerUserId),
  ]);

  return {
    templates,
    schedules: sortSchedulesByPriority(
      schedules.map((s) => serializeSchedule(s, locale, thresholds)),
    ),
  };
}

/**
 * Orders schedules so the most urgent work surfaces first:
 * overdue → due soon → OK, then by soonest due (days, falling back to km).
 */
const DUE_STATUS_ORDER: Record<string, number> = {
  OVERDUE: 0,
  DUE_SOON: 1,
  OK: 2,
};

function sortSchedulesByPriority<
  T extends { dueStatus: string; dueInDays: number | null; dueInKm: number | null },
>(schedules: T[]): T[] {
  return [...schedules].sort((a, b) => {
    const statusDiff =
      (DUE_STATUS_ORDER[a.dueStatus] ?? 3) - (DUE_STATUS_ORDER[b.dueStatus] ?? 3);
    if (statusDiff !== 0) return statusDiff;
    const daysDiff = (a.dueInDays ?? Infinity) - (b.dueInDays ?? Infinity);
    if (daysDiff !== 0) return daysDiff;
    return (a.dueInKm ?? Infinity) - (b.dueInKm ?? Infinity);
  });
}

export async function getScheduleDetailData(scheduleId: string, locale: Locale) {
  const ownerUserId = await getCurrentUserId();
  const thresholds = await getMaintenanceThresholds(ownerUserId);
  if (!(await findScheduleById(scheduleId, ownerUserId))) return null;
  await refreshScheduleDueStatus(prisma, scheduleId, thresholds);
  const schedule = await findScheduleById(scheduleId, ownerUserId);
  if (!schedule) return null;

  const [records, itemDefaults] = await Promise.all([
    listRecordsForSchedule(scheduleId, ownerUserId, locale),
    listDefaultsForSchedule(scheduleId),
  ]);

  return {
    schedule: serializeSchedule(schedule, locale, thresholds),
    records,
    itemDefaults,
    currentOdometerKm: schedule.vehicle.currentOdometerKm,
  };
}

export async function getHistoryPageData(locale: Locale, filters: HistoryFilters = {}) {
  const ownerUserId = await getCurrentUserId();
  const dateRange = {
    ...(filters.fromDate ? { gte: new Date(filters.fromDate) } : {}),
    ...(filters.toDate ? { lte: new Date(`${filters.toDate}T23:59:59`) } : {}),
  };
  const hasDateRange = Boolean(filters.fromDate || filters.toDate);
  const includeNonMaintenance = !filters.category;
  const search = filters.search?.trim();
  const vehicleWhere = { ownerUserId, deletedAt: null };

  const [records, vehicles, fuelEntries, odometerLogs] = await Promise.all([
    listAllRecordsForOwner(ownerUserId, locale, 200, filters),
    prisma.vehicle.findMany({
      where: { ownerUserId, deletedAt: null },
      select: { id: true, make: true, model: true, licensePlate: true },
      orderBy: { createdAt: "asc" },
    }),
    includeNonMaintenance
      ? prisma.fuelEntry.findMany({
          where: {
            vehicle: vehicleWhere,
            ...(filters.vehicleId ? { vehicleId: filters.vehicleId } : {}),
            ...(hasDateRange ? { filledAt: dateRange } : {}),
            ...(search
              ? {
                  OR: [
                    { stationName: { contains: search } },
                    { note: { contains: search } },
                  ],
                }
              : {}),
          },
          include: {
            vehicle: {
              select: { id: true, make: true, model: true, licensePlate: true },
            },
          },
          orderBy: [{ filledAt: "desc" }, { odometerKm: "desc" }],
          take: 100,
        })
      : Promise.resolve([]),
    includeNonMaintenance
      ? prisma.odometerLog.findMany({
          where: {
            vehicle: vehicleWhere,
            ...(filters.vehicleId ? { vehicleId: filters.vehicleId } : {}),
            ...(hasDateRange ? { recordedAt: dateRange } : {}),
          },
          include: {
            vehicle: {
              select: { id: true, make: true, model: true, licensePlate: true },
            },
          },
          orderBy: [{ recordedAt: "desc" }, { odometerKm: "desc" }],
          take: 100,
        })
      : Promise.resolve([]),
  ]);
  const events = buildHistoryEvents(records, fuelEntries, odometerLogs);
  return {
    records,
    events,
    vehicles: vehicles.map((v) => ({
      id: v.id,
      name: [v.make, v.model].filter(Boolean).join(" ") || v.licensePlate || "Vehicle",
    })),
  };
}

type VehicleLabelInput = {
  make: string | null;
  model: string | null;
  licensePlate: string | null;
};

function historyVehicleLabel(vehicle: VehicleLabelInput): string {
  return [vehicle.make, vehicle.model].filter(Boolean).join(" ") || vehicle.licensePlate || "Vehicle";
}

export type HistoryEvent =
  | { kind: "maintenance"; date: string; odometerKm: number | null; record: SerializedMaintenanceRecord }
  | {
      kind: "fuel";
      id: string;
      date: string;
      vehicleId: string;
      vehicleName: string;
      odometerKm: number | null;
      liters: number | null;
      totalCostCents: number;
      currency: string;
      stationName: string | null;
      note: string | null;
    }
  | {
      kind: "odometer";
      id: string;
      date: string;
      vehicleId: string;
      vehicleName: string;
      odometerKm: number;
    };

function buildHistoryEvents(
  records: SerializedMaintenanceRecord[],
  fuelEntries: Array<{
    id: string;
    vehicleId: string;
    filledAt: Date;
    odometerKm: number | null;
    liters: number | null;
    totalCostCents: bigint;
    currency: string;
    stationName: string | null;
    note: string | null;
    vehicle: VehicleLabelInput;
  }>,
  odometerLogs: Array<{
    id: string;
    vehicleId: string;
    recordedAt: Date;
    odometerKm: number;
    vehicle: VehicleLabelInput;
  }>,
): HistoryEvent[] {
  return [
    ...records.map((record) => ({
      kind: "maintenance" as const,
      date: record.performedAt,
      odometerKm: record.odometerKm,
      record,
    })),
    ...fuelEntries.map((entry) => ({
      kind: "fuel" as const,
      id: entry.id,
      date: entry.filledAt.toISOString(),
      vehicleId: entry.vehicleId,
      vehicleName: historyVehicleLabel(entry.vehicle),
      odometerKm: entry.odometerKm,
      liters: entry.liters,
      totalCostCents: Number(entry.totalCostCents),
      currency: entry.currency,
      stationName: entry.stationName,
      note: entry.note,
    })),
    ...odometerLogs.map((log) => ({
      kind: "odometer" as const,
      id: log.id,
      date: log.recordedAt.toISOString(),
      vehicleId: log.vehicleId,
      vehicleName: historyVehicleLabel(log.vehicle),
      odometerKm: log.odometerKm,
    })),
  ]
    .sort((a, b) => {
      const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
      if (dateDiff !== 0) return dateDiff;
      return (b.odometerKm ?? -1) - (a.odometerKm ?? -1);
    })
    .slice(0, 200);
}

export async function getVehicleMaintenanceData(vehicleId: string, locale: Locale) {
  const ownerUserId = await getCurrentUserId();
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: vehicleId, ownerUserId, deletedAt: null },
    select: { id: true, make: true, model: true, currentOdometerKm: true },
  });
  if (!vehicle) return null;

  const thresholds = await getMaintenanceThresholds(ownerUserId);
  await refreshAllScheduleDueStatuses(ownerUserId, thresholds);
  const [templates, schedules] = await Promise.all([
    listMaintenanceTemplates(),
    listSchedulesForVehicle(vehicleId),
  ]);

  return {
    vehicle,
    templates,
    schedules: sortSchedulesByPriority(
      schedules.map((s) => serializeSchedule(s, locale, thresholds)),
    ),
  };
}

export async function seedDefaultSchedulesForVehicle(vehicleId: string) {
  const existing = await prisma.vehicleMaintenanceSchedule.count({
    where: { vehicleId },
  });
  if (existing > 0) return;

  const templates = await listMaintenanceTemplates();
  const vehicle = await prisma.vehicle.findUnique({
    where: { id: vehicleId },
    select: { currentOdometerKm: true },
  });
  if (!vehicle) return;

  const defaultSlugs = [
    "oil_change",
    "air_filter",
    "cabin_filter",
    "brake_fluid",
    "hu_inspection",
    "fuel_additive",
    "tire_rotation",
  ];

  for (const slug of defaultSlugs) {
    const template = templates.find((t) => t.slug === slug);
    if (!template) continue;

    const computed = computeNextDue(
      {
        intervalKm: template.defaultIntervalKm,
        intervalMonths: template.defaultIntervalMonths,
      },
      { performedAt: null, odometerKm: null },
      vehicle.currentOdometerKm,
    );

    await prisma.vehicleMaintenanceSchedule.create({
      data: {
        vehicleId,
        templateId: template.id,
        category: template.category,
        intervalKm: template.defaultIntervalKm,
        intervalMonths: template.defaultIntervalMonths,
        estimatedCostCents:
          template.defaultCostCentsMin != null
            ? template.defaultCostCentsMin
            : undefined,
        baselineOdometerKm: vehicle.currentOdometerKm,
        nextDueAt: computed.nextDueAt,
        nextDueOdometerKm: computed.nextDueOdometerKm,
        dueStatus: computed.dueStatus,
      },
    });
  }
}

export async function createMaintenanceSchedule(input: CreateScheduleInput) {
  const ownerUserId = await getCurrentUserId();
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: input.vehicleId, ownerUserId, deletedAt: null },
  });
  if (!vehicle) throw new Error("Vehicle not found");
  const preferences = await findPreferencesForUser(ownerUserId);

  let template = null;
  if (input.templateId) {
    template = await prisma.maintenanceTemplate.findUnique({
      where: { id: input.templateId },
    });
  }

  const intervalKm =
    input.intervalKm ?? template?.defaultIntervalKm ?? null;
  const intervalMonths =
    input.intervalMonths ?? template?.defaultIntervalMonths ?? null;

  const thresholds = await getMaintenanceThresholds(ownerUserId);
  const computed = computeNextDue(
    { intervalKm, intervalMonths },
    {
      performedAt: null,
      odometerKm: null,
    },
    vehicle.currentOdometerKm,
    new Date(),
    thresholds,
  );

  const currency =
    input.currency ?? vehicle.purchaseCurrency ?? preferences.currency;

  const scheduleId = await prisma.$transaction(async (tx) => {
    const schedule = await tx.vehicleMaintenanceSchedule.create({
      data: {
        vehicleId: input.vehicleId,
        templateId: template?.id,
        customName: input.customName?.trim() || null,
        category:
          (input.category as MaintenanceCategory | undefined) ??
          template?.category ??
          "OTHER",
        intervalKm,
        intervalMonths,
        estimatedCostCents:
          input.estimatedCostCents != null
            ? BigInt(input.estimatedCostCents)
            : template?.defaultCostCentsMin ?? undefined,
        currency,
        notes: input.notes?.trim() || null,
        baselineOdometerKm: vehicle.currentOdometerKm,
        nextDueAt: computed.nextDueAt,
        nextDueOdometerKm: computed.nextDueOdometerKm,
        dueStatus: computed.dueStatus,
      },
    });

    return schedule.id;
  });

  return scheduleId;
}

export async function updateMaintenanceSchedule(input: UpdateScheduleInput) {
  const ownerUserId = await getCurrentUserId();
  const schedule = await findScheduleById(input.scheduleId, ownerUserId);
  if (!schedule) throw new Error("Schedule not found");

  const intervalKm =
    input.intervalKm !== undefined ? input.intervalKm : schedule.intervalKm;
  const intervalMonths =
    input.intervalMonths !== undefined
      ? input.intervalMonths
      : schedule.intervalMonths;

  const lastPerformedAt =
    input.lastPerformedAt !== undefined
      ? input.lastPerformedAt
        ? new Date(input.lastPerformedAt)
        : null
      : schedule.lastPerformedAt;

  const lastOdometerKm =
    input.lastOdometerKm !== undefined
      ? input.lastOdometerKm
      : schedule.lastOdometerKm;

  const thresholds = await getMaintenanceThresholds(ownerUserId);

  await prisma.vehicleMaintenanceSchedule.update({
    where: { id: input.scheduleId },
    data: {
      customName: input.customName?.trim() || schedule.customName,
      category: (input.category as MaintenanceCategory | undefined) ?? schedule.category,
      intervalKm,
      intervalMonths,
      // Stored as the fallback baseline only; if the schedule already has real
      // history, refreshScheduleDueStatus below re-derives these from records.
      lastPerformedAt,
      lastOdometerKm,
      estimatedCostCents:
        input.estimatedCostCents != null
          ? BigInt(input.estimatedCostCents)
          : schedule.estimatedCostCents,
      notes: input.notes !== undefined ? input.notes?.trim() || null : schedule.notes,
      isActive: input.isActive ?? schedule.isActive,
    },
  });

  // Records are authoritative — reconcile the cached last-service + due status
  // so a manual interval edit can never contradict the actual history.
  await refreshScheduleDueStatus(prisma, input.scheduleId, thresholds);
}

export async function logMaintenanceService(
  input: LogMaintenanceInput,
  items: MaintenanceItemInput[] = [],
) {
  const ownerUserId = await getCurrentUserId();
  const schedule = await findScheduleById(input.scheduleId, ownerUserId);
  if (!schedule) throw new Error("Schedule not found");

  const performedAt = new Date(input.performedAt);
  // Today's odometer is only right for a service done today. An older one
  // without a reading stays without one.
  const { timezone } = await findPreferencesForUser(ownerUserId);
  const isPast = input.performedAt < todayIsoDate(timezone);
  const odometerKm =
    input.odometerKm ?? (isPast ? null : schedule.vehicle.currentOdometerKm);
  const costCents = input.costCents ?? 0;
  const cleanItems = dropBlankItems(items);
  const thresholds = await getMaintenanceThresholds(ownerUserId);

  const record = await prisma.$transaction(async (tx) => {
    const created = await tx.maintenanceRecord.create({
      data: {
        vehicleId: schedule.vehicleId,
        scheduleId: schedule.id,
        performedAt,
        odometerKm,
        costCents: BigInt(costCents),
        currency: input.currency ?? schedule.currency,
        vendorName: input.vendorName?.trim() || null,
        title: schedule.customName ?? schedule.template?.nameEn ?? "Maintenance",
        note: input.note?.trim() || null,
        createdByUserId: ownerUserId,
      },
    });

    await createRecordItems(tx, created.id, cleanItems);

    // Only advance the vehicle odometer for a forward-dated service; a
    // back-dated entry must never lower the current reading.
    if (odometerKm != null && odometerKm > schedule.vehicle.currentOdometerKm) {
      await tx.vehicle.update({
        where: { id: schedule.vehicleId },
        data: { currentOdometerKm: odometerKm },
      });
    }

    // Recompute last service + due status from the full history (including the
    // row just created) inside the same transaction — the new record only wins
    // if it is genuinely the most recent service, so old entries can't clobber
    // a newer one.
    await refreshScheduleDueStatus(tx, schedule.id, thresholds);

    return created;
  });

  await refreshAllScheduleDueStatuses(ownerUserId, thresholds);

  if (input.saveAsDefault) {
    await replaceScheduleDefaults(schedule.id, cleanItems);
  }

  if (costCents > 0) {
    const { createExpenseFromMaintenance } = await import("@/lib/services/expenses");
    await createExpenseFromMaintenance({
      vehicleId: schedule.vehicleId,
      occurredAt: performedAt,
      amountCents: costCents,
      currency: input.currency ?? schedule.currency,
      odometerKm,
      maintenanceRecordId: record.id,
      description: schedule.customName ?? schedule.template?.nameEn ?? "Maintenance",
    });
  }

  const { notifyMaintenanceLogged } = await import("@/lib/services/notifications");
  void notifyMaintenanceLogged(ownerUserId, {
    title: record.title ?? "Maintenance",
    vehicleLabel:
      [schedule.vehicle.make, schedule.vehicle.model].filter(Boolean).join(" ") ||
      schedule.vehicle.licensePlate ||
      "Vehicle",
    performedAt,
    costCents,
    currency: input.currency ?? schedule.currency,
  });

  return record.id;
}

export async function updateMaintenanceRecord(
  input: UpdateMaintenanceRecordInput,
  items: MaintenanceItemInput[] = [],
) {
  const ownerUserId = await getCurrentUserId();
  const record = await findRecordForOwner(input.recordId, ownerUserId);
  if (!record) throw new Error("Record not found");

  const performedAt = new Date(input.performedAt);
  const odometerKm = input.odometerKm === undefined ? record.odometerKm : input.odometerKm;
  const costCents = input.costCents ?? Number(record.costCents);
  const cleanItems = dropBlankItems(items);

  await prisma.$transaction(async (tx) => {
    await tx.maintenanceRecord.update({
      where: { id: record.id },
      data: {
        performedAt,
        odometerKm,
        costCents: BigInt(costCents),
        vendorName: input.vendorName?.trim() || null,
        note: input.note?.trim() || null,
      },
    });

    await replaceRecordItems(tx, record.id, cleanItems);
    await syncMaintenanceExpense(tx, record, { performedAt, odometerKm, costCents });
    if (odometerKm !== record.odometerKm) {
      await dropOdometerReading(tx, record.vehicleId, record.odometerKm);
    }

    if (odometerKm != null && odometerKm > record.vehicle.currentOdometerKm) {
      await tx.vehicle.update({
        where: { id: record.vehicle.id },
        data: { currentOdometerKm: odometerKm },
      });
    }
  });

  if (input.saveAsDefault && record.scheduleId) {
    await replaceScheduleDefaults(record.scheduleId, cleanItems);
  }

  await refreshAllScheduleDueStatuses(
    ownerUserId,
    await getMaintenanceThresholds(ownerUserId),
  );
}

/** Keeps the expense booked for a service in step with the edited service. */
async function syncMaintenanceExpense(
  tx: Prisma.TransactionClient,
  record: NonNullable<Awaited<ReturnType<typeof findRecordForOwner>>>,
  next: { performedAt: Date; odometerKm: number | null; costCents: number },
) {
  const booked = await tx.expense.findFirst({
    where: { maintenanceRecordId: record.id, category: "MAINTENANCE" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (next.costCents <= 0) {
    if (booked) await tx.expense.delete({ where: { id: booked.id } });
    return;
  }
  const data = {
    occurredAt: next.performedAt,
    odometerKm: next.odometerKm,
    amountCents: BigInt(next.costCents),
    currency: record.currency,
  };
  if (booked) {
    await tx.expense.update({ where: { id: booked.id }, data });
  } else if (next.costCents !== Number(record.costCents)) {
    // Unchanged costs without an expense: the user deleted it on purpose.
    await tx.expense.create({
      data: {
        ...data,
        vehicleId: record.vehicleId,
        category: "MAINTENANCE",
        maintenanceRecordId: record.id,
        description: record.title,
        createdByUserId: record.createdByUserId,
      },
    });
  }
}

export async function deleteMaintenanceRecordEntry(recordId: string) {
  const ownerUserId = await getCurrentUserId();
  const deleted = await deleteMaintenanceRecordRow(recordId, ownerUserId);
  if (!deleted) throw new Error("Record not found");

  await refreshAllScheduleDueStatuses(
    ownerUserId,
    await getMaintenanceThresholds(ownerUserId),
  );
}

export async function saveScheduleItemDefaults(input: SaveScheduleDefaultsInput) {
  const ownerUserId = await getCurrentUserId();
  const schedule = await findScheduleById(input.scheduleId, ownerUserId);
  if (!schedule) throw new Error("Schedule not found");

  const cleanItems = dropBlankItems(input.items as MaintenanceItemInput[]);
  await replaceScheduleDefaults(schedule.id, cleanItems);
}

export async function clearScheduleItemDefaults(scheduleId: string) {
  const ownerUserId = await getCurrentUserId();
  const schedule = await findScheduleById(scheduleId, ownerUserId);
  if (!schedule) throw new Error("Schedule not found");

  await clearScheduleDefaults(schedule.id);
}

export async function deleteMaintenanceSchedule(scheduleId: string) {
  const ownerUserId = await getCurrentUserId();
  const schedule = await findScheduleById(scheduleId, ownerUserId);
  if (!schedule) throw new Error("Schedule not found");

  await prisma.vehicleMaintenanceSchedule.update({
    where: { id: scheduleId },
    data: { isActive: false },
  });
}

export async function applyWarningSetup(input: SetupWarningInput) {
  const ownerUserId = await getCurrentUserId();
  const schedule = await findScheduleById(input.scheduleId, ownerUserId);
  if (!schedule) throw new Error("Schedule not found");

  if (input.action === "skip") {
    await deleteMaintenanceSchedule(input.scheduleId);
    return;
  }

  const odometerKm = schedule.vehicle.currentOdometerKm;
  const interval = {
    intervalKm: schedule.intervalKm,
    intervalMonths: schedule.intervalMonths,
  };

  if (input.action === "done") {
    if (!input.performedAt) throw new Error("Date required");
    await logMaintenanceService({
      scheduleId: input.scheduleId,
      performedAt: input.performedAt,
      costCents: 0,
      currency: schedule.currency,
      note: "Quick setup",
    });
    return;
  }

  if (input.action === "circa") {
    if (!input.circaMonthsAgo) throw new Error("Approximate period required");
    const lastPerformedAt = circaLastPerformedDate(input.circaMonthsAgo);
    await updateMaintenanceSchedule({
      scheduleId: input.scheduleId,
      estimatedCostCents: undefined,
      lastPerformedAt: lastPerformedAt.toISOString().slice(0, 10),
      lastOdometerKm: null,
      notes: schedule.notes
        ? `${schedule.notes}\n(~${input.circaMonthsAgo} mo. ago, approximate)`
        : `(~${input.circaMonthsAgo} mo. ago, approximate)`,
    });
    return;
  }

  if (input.action === "unknown") {
    const estimate = estimateLastService(interval, odometerKm);
    await updateMaintenanceSchedule({
      scheduleId: input.scheduleId,
      estimatedCostCents: undefined,
      lastPerformedAt: estimate.lastPerformedAt
        ? estimate.lastPerformedAt.toISOString().slice(0, 10)
        : undefined,
      lastOdometerKm: estimate.lastOdometerKm ?? undefined,
      notes: schedule.notes
        ? `${schedule.notes}\n(Estimated — unsure of last service)`
        : "(Estimated — unsure of last service)",
    });
  }
}

export async function bootstrapSchedulesForOwner(ownerUserId: string) {
  const vehicles = await prisma.vehicle.findMany({
    where: { ownerUserId, deletedAt: null },
    select: { id: true },
  });
  for (const vehicle of vehicles) {
    await seedDefaultSchedulesForVehicle(vehicle.id);
  }
}

export async function seedMaintenanceTemplates() {
  for (const seed of MAINTENANCE_TEMPLATE_SEEDS) {
    await prisma.maintenanceTemplate.upsert({
      where: { slug: seed.slug },
      create: {
        slug: seed.slug,
        category: seed.category,
        nameEn: seed.nameEn,
        nameDe: seed.nameDe,
        descriptionEn: seed.descriptionEn,
        descriptionDe: seed.descriptionDe,
        defaultIntervalKm: seed.defaultIntervalKm,
        defaultIntervalMonths: seed.defaultIntervalMonths,
        defaultCostCentsMin: BigInt(seed.defaultCostCentsMin),
        defaultCostCentsMax: BigInt(seed.defaultCostCentsMax),
        sortOrder: seed.sortOrder,
      },
      update: {
        category: seed.category,
        nameEn: seed.nameEn,
        nameDe: seed.nameDe,
        descriptionEn: seed.descriptionEn,
        descriptionDe: seed.descriptionDe,
        defaultIntervalKm: seed.defaultIntervalKm,
        defaultIntervalMonths: seed.defaultIntervalMonths,
        defaultCostCentsMin: BigInt(seed.defaultCostCentsMin),
        defaultCostCentsMax: BigInt(seed.defaultCostCentsMax),
        sortOrder: seed.sortOrder,
      },
    });
  }
}

export {
  getUpcomingSchedulesForOwner,
  countDueSchedulesForOwner,
};
