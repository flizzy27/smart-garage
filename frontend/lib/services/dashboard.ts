import { cache } from "react";
import { getLocale } from "next-intl/server";
import type { Locale } from "@/lib/i18n/routing";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { getCostAnalytics, type CostAnalytics } from "@/lib/costs/analytics";
import type { Money } from "@/lib/costs/money";
import { getPrimaryVehicleForOwner } from "@/lib/repositories/dashboard";
import {
  countDueSchedulesForOwner,
  getUpcomingSchedulesForOwner,
} from "@/lib/repositories/maintenance";
import { dueState } from "@/lib/maintenance/scheduler";
import { scheduleDisplayName } from "@/lib/maintenance/display";
import {
  findPreferencesForUser,
  getMaintenanceThresholds,
} from "@/lib/repositories/preferences";
import { isSupersededPolicy } from "@/lib/insurance/superseded";
import { prisma } from "@/lib/prisma";
import { resolveVehicleAccess } from "@/lib/vehicles/access";

/** This month against last month in the main currency; null without costs. */
function monthTrendPercent({ currency, thisMonth, lastMonth }: CostAnalytics): number | null {
  const cents = (amounts: Money[]) => amounts.find((m) => m.currency === currency)?.cents ?? 0;
  const previous = cents(lastMonth);
  if (previous > 0) return Math.round(((cents(thisMonth) - previous) / previous) * 100);
  return cents(thisMonth) > 0 ? 100 : null;
}

export const getDashboardStats = cache(async () => {
  const ownerUserId = await getCurrentUserId();
  const locale = (await getLocale()) as Locale;

  // First, so that everything below reads current deadlines.
  const dueSoonCount = await countDueSchedulesForOwner(ownerUserId);

  const [
    primaryVehicle,
    costs,
    upcomingMaintenance,
    thresholds,
    preferences,
    recentFuel,
  ] =
    await Promise.all([
      getPrimaryVehicleForOwner(ownerUserId),
      getCostAnalytics(ownerUserId, locale),
      getUpcomingSchedulesForOwner(ownerUserId, locale, 8),
      getMaintenanceThresholds(ownerUserId),
      findPreferencesForUser(ownerUserId),
      prisma.fuelEntry.findMany({
        where: { vehicle: { ownerUserId, deletedAt: null } },
        include: {
          vehicle: {
            select: { make: true, model: true, licensePlate: true },
          },
        },
        orderBy: [{ filledAt: "desc" }],
        take: 3,
      }),
    ]);

  const [nextInspection, currentInsurance, access] = primaryVehicle
    ? await Promise.all([
        prisma.vehicleInspection.findFirst({
          where: { vehicleId: primaryVehicle.id },
          orderBy: { nextDueAt: "asc" },
        }),
        prisma.insurancePolicy
          .findMany({
            where: { vehicleId: primaryVehicle.id },
            orderBy: { endDate: "desc" },
          })
          .then((all) => all.find((policy) => !isSupersededPolicy(policy, all)) ?? null),
        resolveVehicleAccess(ownerUserId, primaryVehicle.id),
      ])
    : [null, null, null];

  const vehicleAlerts =
    primaryVehicle?.maintenanceSchedules.map((schedule) => {
      const computed = dueState(
        schedule.nextDueAt,
        schedule.nextDueOdometerKm,
        primaryVehicle.currentOdometerKm,
        new Date(),
        thresholds,
      );

      return {
        id: schedule.id,
        name: scheduleDisplayName(schedule, locale),
        dueStatus: computed.dueStatus,
        dueInDays: computed.dueInDays,
        dueInKm: computed.dueInKm,
      };
    }) ?? [];

  return {
    primaryVehicle,
    canEditPrimary: access?.canEdit ?? false,
    /** Only shared vehicles: the totals below count own ones and would all be empty. */
    onlyShared: primaryVehicle != null && access?.role !== "OWNER",
    vehicleAlerts,
    expenses: {
      current: costs.thisMonth,
      trendPercent: monthTrendPercent(costs),
    },
    dueSoonCount,
    upcomingMaintenance,
    nextInspection,
    currentInsurance,
    recentFuel: recentFuel.map((entry) => ({
      id: entry.id,
      vehicleName:
        [entry.vehicle.make, entry.vehicle.model].filter(Boolean).join(" ") ||
        entry.vehicle.licensePlate ||
        "Vehicle",
      filledAt: entry.filledAt.toISOString(),
      liters: entry.liters,
      totalCostCents: Number(entry.totalCostCents),
      currency: entry.currency,
    })),
    preferences,
  };
});
