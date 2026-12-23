import { describe, expect, it } from "vitest";
import { insuranceCosts, summarizeCosts, withoutDuplicates, type CostItem } from "@/lib/costs/summary";

const item = (day: string, cents: number, extra: Partial<CostItem> = {}): CostItem => ({
  vehicleId: "v1",
  category: "MAINTENANCE",
  day,
  cents,
  currency: "EUR",
  ...extra,
});
const options = { today: "2026-12-23", currency: "EUR", locale: "en" };

describe("summarizeCosts", () => {
  it("groups by calendar month and leaves out future costs", () => {
    const result = summarizeCosts(
      [item("2026-12-01", 7_000), item("2026-11-30", 30_000), item("2025-12-31", 900), item("2027-06-01", 100_000)],
      options,
    );
    expect(result.thisMonth).toEqual([{ currency: "EUR", cents: 7_000 }]);
    expect(result.lastMonth).toEqual([{ currency: "EUR", cents: 30_000 }]);
    expect(result.twelveMonths).toEqual([{ currency: "EUR", cents: 37_000 }]);
    expect(result.monthlyTrend).toHaveLength(12);
    expect(result.monthlyTrend.at(-1)?.value).toBe(70);
    expect(result.byYear).toEqual([
      { year: "2026", totals: [{ currency: "EUR", cents: 37_000 }] },
      { year: "2025", totals: [{ currency: "EUR", cents: 900 }] },
    ]);
  });

  it("never adds up different currencies", () => {
    const result = summarizeCosts([item("2026-12-01", 100), item("2026-12-02", 50, { currency: "USD" })], options);
    expect(result.thisMonth).toEqual([
      { currency: "EUR", cents: 100 },
      { currency: "USD", cents: 50 },
    ]);
    expect(result.monthlyTrend.at(-1)?.value).toBe(1);
    expect(result.currency).toBe("EUR");
  });

  it("charts the currency in use when the preferred one has no costs", () => {
    expect(summarizeCosts([item("2026-12-01", 50, { currency: "USD" })], options).currency).toBe("USD");
  });
});

describe("withoutDuplicates", () => {
  it("counts a fill-up that was also entered as an expense once", () => {
    const expense = item("2026-12-01", 8_000, { category: "FUEL" });
    const fillUps = [item("2026-12-01", 8_000, { category: "FUEL" }), item("2026-12-01", 5_000, { category: "FUEL" })];
    expect(withoutDuplicates([expense], fillUps)).toEqual([expense, fillUps[1]]);
  });

  it("keeps two equal fill-ups on one day when only one was entered twice", () => {
    const fillUp = item("2026-12-01", 8_000, { category: "FUEL" });
    expect(withoutDuplicates([fillUp], [fillUp, fillUp])).toHaveLength(2);
  });

  it("only matches expenses that can be the same purchase", () => {
    const booked = (category: CostItem["category"], other: CostItem["category"]) =>
      withoutDuplicates(
        [item("2026-12-01", 5_000, { category })],
        [item("2026-12-01", 5_000, { category: other })],
      ).length;
    expect(booked("TAX", "FUEL")).toBe(2);
    expect(booked("OTHER", "FUEL")).toBe(2);
    expect(booked("FUEL", "MODIFICATION")).toBe(2);
    expect(booked("ACCESSORY", "MODIFICATION")).toBe(1);
    expect(booked("REPAIR", "MODIFICATION")).toBe(1);
    expect(booked("OTHER", "MODIFICATION")).toBe(1);
  });
});

describe("insuranceCosts", () => {
  const policy = {
    vehicleId: "v1",
    premiumCents: 120_000,
    currency: "EUR",
    startDay: "2026-01-01",
    endDay: "2026-12-31",
    autoRenew: false,
    superseded: false,
  };
  const sum = (items: CostItem[]) => items.reduce((total, i) => total + i.cents, 0);

  it("spreads the yearly premium over the insured months", () => {
    const items = insuranceCosts([policy], [], "2026-12-23");
    expect(items).toHaveLength(12);
    expect(sum(items)).toBe(120_000);
    expect(items[0]).toMatchObject({ category: "INSURANCE", day: "2026-01-01", cents: 10_000 });
  });

  it("counts partial months by day", () => {
    const items = insuranceCosts([{ ...policy, startDay: "2026-04-16", endDay: "2026-04-30" }], [], "2026-12-23");
    expect(items).toEqual([expect.objectContaining({ day: "2026-04-16", cents: 5_000 })]);
  });

  it("continues a renewing policy unless another one replaced it", () => {
    const old = { ...policy, startDay: "2025-01-01", endDay: "2025-12-31", autoRenew: true };
    expect(insuranceCosts([old], [], "2026-12-23")).toHaveLength(24);
    expect(insuranceCosts([{ ...old, superseded: true }], [], "2026-12-23")).toHaveLength(12);
    expect(insuranceCosts([{ ...old, autoRenew: false }], [], "2026-12-23")).toHaveLength(12);
  });

  it("does not count the premium in years where it was booked as an expense", () => {
    const booked = item("2026-02-01", 118_000, { category: "INSURANCE" });
    expect(insuranceCosts([policy], [booked], "2026-12-23")).toEqual([]);
    expect(insuranceCosts([policy], [{ ...booked, vehicleId: "v2" }], "2026-12-23")).toHaveLength(12);
  });
});
