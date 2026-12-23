import { sumByCurrency, type Money } from "@/lib/costs/money";
import { plausibleReadings } from "@/lib/fuel/plausible-readings";
import type { SerializedFuelEntry } from "@/lib/repositories/fuel";

export type FuelConsumptionSegment = {
  id: string;
  fromDate: string;
  toDate: string;
  distanceKm: number;
  liters: number;
  consumptionLPer100Km: number;
  /** Null when a fill-up was paid in another currency than the rest. */
  costCents: number | null;
};

export type FuelChartPoint = {
  label: string;
  value: number;
  date: string;
};

export type FuelAnalytics = {
  totalEntries: number;
  totalLiters: number;
  totalCost: Money[];
  /** Prices, averages and cost charts cover the fill-ups in this currency. */
  currency: string;
  avgPricePerLiter: number | null;
  avgConsumptionLPer100Km: number | null;
  avgCostPer100KmCents: number | null;
  totalDistanceKm: number;
  projectedAnnualLiters: number | null;
  projectedAnnualCostCents: number | null;
  projectedAnnualKm: number | null;
  segments: FuelConsumptionSegment[];
  priceHistory: FuelChartPoint[];
  consumptionHistory: FuelChartPoint[];
  monthlyCostHistory: FuelChartPoint[];
};

function daysBetweenIso(start: string, end: string): number {
  const diff = new Date(end).getTime() - new Date(start).getTime();
  return Math.max(diff / 86_400_000, 1);
}

function pricePerLiter(entry: SerializedFuelEntry): number | null {
  if (entry.liters == null || entry.liters <= 0) return null;
  return entry.totalCostCents / 100 / entry.liters;
}

function shortDate(iso: string): string {
  return iso.slice(0, 10);
}

/** Oldest first. Dates have no time, so the odometer orders fill-ups of one day. */
function byTime(a: SerializedFuelEntry, b: SerializedFuelEntry): number {
  return (
    new Date(a.filledAt).getTime() - new Date(b.filledAt).getTime() ||
    (a.odometerKm ?? 0) - (b.odometerKm ?? 0)
  );
}

/**
 * Consumption can only be measured from one full tank to the next: what went in
 * after the first is what was burned in between, partial fill-ups included.
 * A full tank without a (plausible) reading just makes the stretch longer. A
 * missing fill-up or an unknown volume ends it, measuring starts over.
 */
function measureSegments(
  vehicleEntries: SerializedFuelEntry[],
  currency: string,
): FuelConsumptionSegment[] {
  const sorted = [...vehicleEntries].sort(byTime);
  const readings = new Map(
    plausibleReadings(
      sorted.flatMap(({ id, odometerKm }) => (odometerKm == null ? [] : [{ id, odometerKm }])),
    ).map((r) => [r.id, r.odometerKm]),
  );

  const segments: FuelConsumptionSegment[] = [];
  let start: { date: string; odometerKm: number } | null = null;
  let liters = 0;
  let costCents: number | null = 0;

  for (const entry of sorted) {
    const odometerKm = readings.get(entry.id);
    if (entry.missedPrevious || !entry.liters) start = null;
    liters += entry.liters ?? 0;
    costCents =
      costCents != null && entry.currency === currency ? costCents + entry.totalCostCents : null;
    if (!entry.isFullTank || odometerKm == null) continue;

    if (start && odometerKm > start.odometerKm) {
      const distanceKm = odometerKm - start.odometerKm;
      segments.push({
        id: entry.id,
        fromDate: start.date,
        toDate: entry.filledAt,
        distanceKm,
        liters,
        consumptionLPer100Km: (liters / distanceKm) * 100,
        costCents,
      });
    }
    start = { date: entry.filledAt, odometerKm };
    liters = 0;
    costCents = 0;
  }
  return segments;
}

export function computeFuelAnalytics(
  entries: SerializedFuelEntry[],
  preferredCurrency: string,
): FuelAnalytics {
  const totalEntries = entries.length;
  const totalLiters = entries.reduce((sum, e) => sum + (e.liters ?? 0), 0);
  const totalCost = sumByCurrency(
    entries.map((e) => ({ currency: e.currency, cents: e.totalCostCents })),
    preferredCurrency,
  );
  const currency = totalCost[0]?.currency ?? preferredCurrency;
  const sorted = [...entries].sort(byTime);
  const sameCurrency = sorted.filter((e) => e.currency === currency);

  const priced = sameCurrency.filter((e) => pricePerLiter(e) != null);
  const pricedLiters = priced.reduce((sum, e) => sum + e.liters!, 0);
  const avgPricePerLiter =
    pricedLiters > 0
      ? priced.reduce((sum, e) => sum + e.totalCostCents, 0) / 100 / pricedLiters
      : null;

  const priceHistory: FuelChartPoint[] = priced.map((entry) => ({
    label: shortDate(entry.filledAt),
    value: pricePerLiter(entry)!,
    date: entry.filledAt,
  }));

  const byVehicle = new Map<string, SerializedFuelEntry[]>();
  for (const entry of entries) {
    const list = byVehicle.get(entry.vehicleId) ?? [];
    list.push(entry);
    byVehicle.set(entry.vehicleId, list);
  }

  const segments: FuelConsumptionSegment[] = [];
  let annualKm = 0;
  let annualLiters = 0;
  for (const vehicleEntries of byVehicle.values()) {
    const own = measureSegments(vehicleEntries, currency);
    segments.push(...own);
    // Only measured stretches count, in distance as well as in time.
    const days = own.reduce((sum, s) => sum + daysBetweenIso(s.fromDate, s.toDate), 0);
    if (days > 0) {
      annualKm += (own.reduce((sum, s) => sum + s.distanceKm, 0) / days) * 365;
      annualLiters += (own.reduce((sum, s) => sum + s.liters, 0) / days) * 365;
    }
  }

  segments.sort(
    (a, b) => new Date(a.toDate).getTime() - new Date(b.toDate).getTime(),
  );

  const totalDistanceKm = segments.reduce((sum, s) => sum + s.distanceKm, 0);
  const segmentLiters = segments.reduce((sum, s) => sum + s.liters, 0);
  const avgConsumptionLPer100Km =
    totalDistanceKm > 0 ? (segmentLiters / totalDistanceKm) * 100 : null;

  const costed = segments.filter((s) => s.costCents != null);
  const costedKm = costed.reduce((sum, s) => sum + s.distanceKm, 0);
  const avgCostPer100KmCents =
    costedKm > 0
      ? Math.round((costed.reduce((sum, s) => sum + s.costCents!, 0) / costedKm) * 100)
      : null;

  const consumptionHistory: FuelChartPoint[] = segments.map((segment) => ({
    label: shortDate(segment.toDate),
    value: segment.consumptionLPer100Km,
    date: segment.toDate,
  }));

  const monthly = new Map<string, number>();
  for (const entry of sameCurrency) {
    const key = entry.filledAt.slice(0, 7);
    monthly.set(key, (monthly.get(key) ?? 0) + entry.totalCostCents);
  }
  const monthlyCostHistory: FuelChartPoint[] = [...monthly.entries()].map(
    ([month, cents]) => ({ label: month, value: cents / 100, date: `${month}-01` }),
  );

  let projectedAnnualLiters: number | null = null;
  let projectedAnnualKm: number | null = null;
  if (segments.length > 0) {
    projectedAnnualKm = annualKm;
    projectedAnnualLiters = annualLiters;
  } else if (totalLiters > 0 && sorted.length >= 2) {
    const days = daysBetweenIso(sorted[0].filledAt, sorted[sorted.length - 1].filledAt);
    projectedAnnualLiters = totalLiters * (365 / days);
  }

  const projectedAnnualCostCents =
    projectedAnnualLiters != null && avgPricePerLiter != null
      ? Math.round(projectedAnnualLiters * avgPricePerLiter * 100)
      : null;

  return {
    totalEntries,
    totalLiters,
    totalCost,
    currency,
    avgPricePerLiter,
    avgConsumptionLPer100Km,
    avgCostPer100KmCents,
    totalDistanceKm,
    projectedAnnualLiters,
    projectedAnnualCostCents,
    projectedAnnualKm,
    segments,
    priceHistory,
    consumptionHistory,
    monthlyCostHistory,
  };
}
