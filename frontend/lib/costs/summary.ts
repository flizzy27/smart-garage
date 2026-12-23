import type { ExpenseCategory } from "@prisma/client";
import { sumByCurrency, type Money } from "@/lib/costs/money";
import { plausibleReadings } from "@/lib/fuel/plausible-readings";

export type CostCategory = ExpenseCategory | "MODIFICATION";

/** One cost on one calendar day (`YYYY-MM-DD`), whatever it was entered as. */
export type CostItem = Money & {
  vehicleId: string;
  category: CostCategory;
  day: string;
};

export type InsuranceCostPolicy = {
  vehicleId: string;
  /** Per year. */
  premiumCents: number;
  currency: string;
  startDay: string;
  endDay: string;
  autoRenew: boolean;
  /** Replaced by a later policy, see `isSupersededPolicy`. */
  superseded: boolean;
};

export type CostChartPoint = { date: string; label: string; value: number };

const DAY_MS = 86_400_000;
const toTime = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => (toTime(to) - toTime(from)) / DAY_MS;

/** First day of the month `offset` months away from `day`. */
function monthStart(day: string, offset = 0): string {
  return toDay(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + offset, 1));
}

/** Categories under which people book a modification as an expense. */
const MODIFICATION_EXPENSES = ["ACCESSORY", "REPAIR", "OTHER"];

/**
 * Adds fill-ups or modifications to the expenses, except those that were
 * entered as an expense as well: same vehicle, day, amount and kind. Round
 * amounts are common, so an equal tax payment must not swallow a fill-up.
 */
export function withoutDuplicates(expenses: CostItem[], others: CostItem[]): CostItem[] {
  const kind = (i: CostItem) =>
    MODIFICATION_EXPENSES.includes(i.category) ? "MODIFICATION" : i.category;
  const key = (i: CostItem) => [i.vehicleId, i.day, i.cents, i.currency, kind(i)].join("|");
  const booked = new Map<string, number>();
  for (const expense of expenses) {
    booked.set(key(expense), (booked.get(key(expense)) ?? 0) + 1);
  }
  const extra = others.filter((item) => {
    const left = booked.get(key(item)) ?? 0;
    if (left > 0) booked.set(key(item), left - 1);
    return left === 0;
  });
  return [...expenses, ...extra];
}

/**
 * Spreads yearly premiums over the insured months. A renewing policy goes on
 * after its end unless another one has replaced it. In a calendar year with insurance
 * expenses for the vehicle those count instead, so nothing is counted twice.
 */
export function insuranceCosts(
  policies: InsuranceCostPolicy[],
  expenses: CostItem[],
  today: string,
): CostItem[] {
  const bookedYears = new Set(
    expenses
      .filter((e) => e.category === "INSURANCE")
      .map((e) => `${e.vehicleId}|${e.day.slice(0, 4)}`),
  );
  const lastDay = toDay(toTime(monthStart(today, 1)) - DAY_MS);
  const items: CostItem[] = [];

  for (const policy of policies) {
    const renews = policy.autoRenew && !policy.superseded;
    const end = renews || policy.endDay > lastDay ? lastDay : policy.endDay;

    for (let month = monthStart(policy.startDay); month <= end; month = monthStart(month, 1)) {
      if (bookedYears.has(`${policy.vehicleId}|${month.slice(0, 4)}`)) continue;
      const following = monthStart(month, 1);
      const monthEnd = toDay(toTime(following) - DAY_MS);
      const from = policy.startDay > month ? policy.startDay : month;
      const to = end < monthEnd ? end : monthEnd;
      const share = (daysBetween(from, to) + 1) / daysBetween(month, following);
      items.push({
        vehicleId: policy.vehicleId,
        category: "INSURANCE",
        day: from,
        cents: Math.round((policy.premiumCents / 12) * share),
        currency: policy.currency,
      });
    }
  }
  return items;
}

function groupTotals<K extends string>(
  items: CostItem[],
  key: (item: CostItem) => K,
  currency: string,
): Array<{ key: K; totals: Money[] }> {
  const groups = new Map<K, CostItem[]>();
  for (const item of items) {
    groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  }
  return [...groups].map(([group, list]) => ({
    key: group,
    totals: sumByCurrency(list, currency),
  }));
}

export function summarizeCosts(
  allItems: CostItem[],
  options: { today: string; currency: string; locale: string },
) {
  const { today, locale } = options;
  const items = allItems.filter((i) => i.day <= today && i.cents !== 0);
  const yearStart = monthStart(today, -11);
  const recent = items.filter((i) => i.day >= yearStart);

  // Charts have one axis and show one currency: the preferred one if it is in use.
  const used = sumByCurrency(recent.length > 0 ? recent : items, options.currency);
  const currency = used[0]?.currency ?? options.currency;

  const inMonth = (offset: number) => {
    const month = monthStart(today, offset).slice(0, 7);
    return recent.filter((i) => i.day.startsWith(month));
  };
  const byAmount = (a: { totals: Money[] }, b: { totals: Money[] }) =>
    (b.totals[0]?.cents ?? 0) - (a.totals[0]?.cents ?? 0);

  return {
    currency,
    thisMonth: sumByCurrency(inMonth(0), currency),
    lastMonth: sumByCurrency(inMonth(-1), currency),
    twelveMonths: sumByCurrency(recent, currency),
    monthlyTrend: Array.from({ length: 12 }, (_, i): CostChartPoint => {
      const start = monthStart(today, i - 11);
      return {
        date: start.slice(0, 7),
        label: new Date(start).toLocaleDateString(locale, {
          month: "short",
          year: "2-digit",
          timeZone: "UTC",
        }),
        value:
          (sumByCurrency(inMonth(i - 11)).find((m) => m.currency === currency)?.cents ?? 0) / 100,
      };
    }),
    byCategory: groupTotals(recent, (i) => i.category, currency)
      .map(({ key, totals }) => ({ category: key, totals }))
      .sort(byAmount),
    byVehicle: groupTotals(recent, (i) => i.vehicleId, currency)
      .map(({ key, totals }) => ({ vehicleId: key, totals }))
      .sort(byAmount),
    byYear: groupTotals(items, (i) => i.day.slice(0, 4), currency)
      .map(({ key, totals }) => ({ year: key, totals }))
      .sort((a, b) => b.year.localeCompare(a.year)),
  };
}

/** Too short a period would turn one large bill into an absurd rate. */
const MIN_DAYS_FOR_RATE = 30;

/**
 * Costs per kilometre of one vehicle over the last twelve months. Costs and
 * distance cover the same period: from the first to the last odometer reading.
 */
export function costPerKm(
  items: CostItem[],
  readings: Array<{ day: string; odometerKm: number }>,
  today: string,
  currency: string,
): Money[] | null {
  const yearStart = monthStart(today, -11);
  const known = plausibleReadings(
    readings
      .filter((r) => r.day >= yearStart && r.day <= today)
      .sort((a, b) => a.day.localeCompare(b.day) || a.odometerKm - b.odometerKm),
  );
  const first = known[0];
  const last = known.at(-1);
  if (!first || !last) return null;
  const km = last.odometerKm - first.odometerKm;
  if (km <= 0 || daysBetween(first.day, last.day) < MIN_DAYS_FOR_RATE) return null;

  // What was paid on the first day belongs to the distance before it.
  const spent = sumByCurrency(
    items.filter((i) => i.day > first.day && i.day <= last.day),
    currency,
  );
  return spent.length > 0 ? spent.map((m) => ({ ...m, cents: m.cents / km })) : null;
}
