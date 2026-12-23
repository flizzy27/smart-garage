import { isSupersededPolicy } from "@/lib/insurance/superseded";
import { prisma } from "@/lib/prisma";
import { todayIsoDate } from "@/lib/regional/date";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { listOdometerReadings } from "@/lib/repositories/vehicle-odometer";
import { vehicleAccessWhere } from "@/lib/vehicles/access";
import {
  costPerKm,
  insuranceCosts,
  summarizeCosts,
  withoutDuplicates,
  type CostItem,
} from "@/lib/costs/summary";

export type CostAnalytics = Awaited<ReturnType<typeof getCostAnalytics>>;

const toDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * All costs of the user's own vehicles, or of one vehicle they have access to:
 * expenses (including those booked for services), fill-ups, modifications and
 * insurance premiums. The dashboard and the cost page both read this.
 */
export async function getCostAnalytics(userId: string, locale: string, vehicleId?: string) {
  const { currency, timezone } = await findPreferencesForUser(userId);
  const today = todayIsoDate(timezone);

  const vehicles = await prisma.vehicle.findMany({
    where: vehicleId
      ? { id: vehicleId, ...vehicleAccessWhere(userId) }
      : { ownerUserId: userId, deletedAt: null },
    select: { id: true, make: true, model: true, licensePlate: true },
  });
  const where = { vehicleId: { in: vehicles.map((v) => v.id) } };

  const [expenseRows, fuelRows, modificationRows, policyRows, readings] = await Promise.all([
    prisma.expense.findMany({
      where,
      select: { vehicleId: true, category: true, occurredAt: true, amountCents: true, currency: true },
    }),
    prisma.fuelEntry.findMany({
      where,
      select: { vehicleId: true, filledAt: true, totalCostCents: true, currency: true },
    }),
    prisma.vehicleModification.findMany({
      where: { ...where, costCents: { gt: 0 } },
      select: { vehicleId: true, installedAt: true, costCents: true, currency: true },
    }),
    prisma.insurancePolicy.findMany({
      where,
      select: {
        vehicleId: true,
        premiumCents: true,
        currency: true,
        startDate: true,
        endDate: true,
        autoRenew: true,
      },
    }),
    listOdometerReadings(where.vehicleId.in),
  ]);

  const expenses = expenseRows.map((e): CostItem => ({
    vehicleId: e.vehicleId,
    category: e.category,
    day: toDay(e.occurredAt),
    cents: Number(e.amountCents),
    currency: e.currency,
  }));
  const fillUps = fuelRows.map((f): CostItem => ({
    vehicleId: f.vehicleId,
    category: "FUEL",
    day: toDay(f.filledAt),
    cents: Number(f.totalCostCents),
    currency: f.currency,
  }));
  const modifications = modificationRows.flatMap((m): CostItem[] =>
    m.installedAt
      ? [
          {
            vehicleId: m.vehicleId,
            category: "MODIFICATION",
            day: toDay(m.installedAt),
            cents: Number(m.costCents),
            currency: m.currency ?? currency,
          },
        ]
      : [],
  );
  const premiums = insuranceCosts(
    policyRows.map((p) => ({
      vehicleId: p.vehicleId,
      premiumCents: Number(p.premiumCents),
      currency: p.currency,
      startDay: toDay(p.startDate),
      endDay: toDay(p.endDate),
      autoRenew: p.autoRenew,
      superseded: isSupersededPolicy(p, policyRows),
    })),
    expenses,
    today,
  );

  const items = [...withoutDuplicates(expenses, [...fillUps, ...modifications]), ...premiums];
  const summary = summarizeCosts(items, { today, currency, locale });
  const nameOf = new Map(
    vehicles.map((v) => [
      v.id,
      [v.make, v.model].filter(Boolean).join(" ") || v.licensePlate || v.id,
    ]),
  );

  return {
    ...summary,
    byVehicle: summary.byVehicle.map((row) => ({
      ...row,
      name: nameOf.get(row.vehicleId) ?? row.vehicleId,
      perKm: costPerKm(
        items.filter((i) => i.vehicleId === row.vehicleId),
        readings.filter((r) => r.vehicleId === row.vehicleId),
        today,
        summary.currency,
      ),
    })),
    /** Costs without an installation date cannot be placed in any month. */
    undatedModifications: modificationRows.filter((m) => !m.installedAt).length,
  };
}
