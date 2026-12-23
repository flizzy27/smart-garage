import { describe, expect, it } from "vitest";
import { computeFuelAnalytics } from "@/lib/fuel/analytics";
import type { SerializedFuelEntry } from "@/lib/repositories/fuel";

function entry(
  id: string,
  filledAt: string,
  odometerKm: number | null,
  liters: number | null,
  totalCostCents: number,
  extra: Partial<SerializedFuelEntry> = {},
): SerializedFuelEntry {
  return {
    id,
    vehicleId: "v1",
    vehicleName: "Test",
    filledAt: new Date(filledAt).toISOString(),
    odometerKm,
    liters,
    totalCostCents,
    currency: "EUR",
    stationName: null,
    note: null,
    isFullTank: true,
    missedPrevious: false,
    ...extra,
  };
}

describe("computeFuelAnalytics", () => {
  it("computes consumption from the distance between two fill-ups", () => {
    const result = computeFuelAnalytics([
      entry("a", "2026-01-01", 10_000, 40, 6_000),
      entry("b", "2026-01-15", 10_500, 40, 6_000),
    ], "EUR");

    // 40 L over 500 km.
    expect(result.avgConsumptionLPer100Km).toBeCloseTo(8, 5);
    expect(result.totalDistanceKm).toBe(500);
  });

  it("reports cost per 100 km in cents, not per kilometre", () => {
    const result = computeFuelAnalytics([
      entry("a", "2026-01-01", 10_000, 50, 7_500),
      entry("b", "2026-01-15", 10_500, 50, 7_500),
    ], "EUR");

    // 50 L / 500 km = 10 L/100km at 1.50 €/L = 15.00 € per 100 km.
    expect(result.avgCostPer100KmCents).toBe(1_500);
  });

  it("ignores a fill-up without an odometer reading for consumption", () => {
    const result = computeFuelAnalytics([
      entry("a", "2026-01-01", 10_000, 40, 6_000),
      entry("b", "2026-01-10", null, 40, 6_000),
    ], "EUR");

    expect(result.segments).toHaveLength(0);
    expect(result.avgConsumptionLPer100Km).toBeNull();
  });

  it("skips a backwards odometer instead of producing negative distance", () => {
    const result = computeFuelAnalytics([
      entry("a", "2026-01-01", 10_500, 40, 6_000),
      entry("b", "2026-01-10", 10_000, 40, 6_000),
    ], "EUR");

    expect(result.totalDistanceKm).toBe(0);
    expect(result.segments).toHaveLength(0);
  });

  it("still totals volume and cost when no odometer is tracked", () => {
    const result = computeFuelAnalytics([
      entry("a", "2026-01-01", null, 30, 4_500),
      entry("b", "2026-02-01", null, 30, 4_500),
    ], "EUR");

    expect(result.totalLiters).toBe(60);
    expect(result.totalCost).toEqual([{ currency: "EUR", cents: 9_000 }]);
    expect(result.avgPricePerLiter).toBeCloseTo(1.5, 5);
  });

  it("returns an empty analysis for no entries", () => {
    const result = computeFuelAnalytics([], "EUR");
    expect(result.totalEntries).toBe(0);
    expect(result.avgPricePerLiter).toBeNull();
    expect(result.projectedAnnualLiters).toBeNull();
  });

  it("measures from full tank to full tank and counts partial fill-ups in between", () => {
    const result = computeFuelAnalytics(
      [
        entry("a", "2026-01-01", 10_000, 50, 7_500),
        entry("b", "2026-01-10", 10_500, 20, 3_000, { isFullTank: false }),
        entry("c", "2026-01-20", 11_000, 60, 9_000),
      ],
      "EUR",
    );
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]).toMatchObject({ distanceKm: 1_000, liters: 80, costCents: 12_000 });
    expect(result.avgConsumptionLPer100Km).toBeCloseTo(8, 5);
  });

  it("does not measure across a fill-up that was never logged", () => {
    const result = computeFuelAnalytics(
      [
        entry("a", "2026-01-01", 10_000, 50, 7_500),
        entry("b", "2026-02-01", 12_000, 50, 7_500, { missedPrevious: true }),
        entry("c", "2026-02-10", 12_500, 40, 6_000),
      ],
      "EUR",
    );
    expect(result.segments).toHaveLength(1);
    expect(result.avgConsumptionLPer100Km).toBeCloseTo(8, 5);
  });

  it("bridges a fill-up without a reading instead of losing both stretches", () => {
    const result = computeFuelAnalytics(
      [
        entry("a", "2026-01-01", 10_000, 40, 6_000),
        entry("b", "2026-01-31", null, 40, 6_000),
        entry("c", "2026-03-02", 11_000, 40, 6_000),
      ],
      "EUR",
    );
    expect(result.totalDistanceKm).toBe(1_000);
    expect(result.avgConsumptionLPer100Km).toBeCloseTo(8, 5);
    expect(result.projectedAnnualKm).toBeCloseTo((1_000 / 60) * 365, 5);
  });

  it("does not depend on the list order of two fill-ups on one day", () => {
    const list = [
      entry("a", "2026-01-01", 10_000, 40, 6_000),
      entry("b", "2026-01-10", 10_500, 40, 6_000),
      entry("c", "2026-01-10", 11_000, 40, 6_000),
    ];
    expect(computeFuelAnalytics(list, "EUR").segments).toHaveLength(2);
    expect(computeFuelAnalytics([...list].reverse(), "EUR").segments).toHaveLength(2);
  });

  it("ignores a mistyped reading", () => {
    const result = computeFuelAnalytics(
      [
        entry("a", "2026-01-01", 10_000, 40, 6_000),
        entry("b", "2026-01-10", 105_000, 40, 6_000),
        entry("c", "2026-01-20", 11_000, 40, 6_000),
      ],
      "EUR",
    );
    expect(result.totalDistanceKm).toBe(1_000);
  });

  it("weights averages by volume and distance", () => {
    const result = computeFuelAnalytics(
      [
        entry("a", "2026-01-01", 10_000, 1, 300),
        entry("b", "2026-01-10", 10_010, 1, 300),
        entry("c", "2026-01-20", 11_010, 98, 9_800),
      ],
      "EUR",
    );
    expect(result.avgPricePerLiter).toBeCloseTo(1.04, 5);
    expect(result.avgCostPer100KmCents).toBe(1_000);
  });

  it("keeps currencies apart", () => {
    const result = computeFuelAnalytics(
      [
        entry("a", "2026-01-01", 10_000, 50, 10_000),
        entry("b", "2026-01-10", 10_500, 50, 5_000, { currency: "USD" }),
      ],
      "EUR",
    );
    expect(result.currency).toBe("EUR");
    expect(result.totalCost).toEqual([
      { currency: "EUR", cents: 10_000 },
      { currency: "USD", cents: 5_000 },
    ]);
    expect(result.avgPricePerLiter).toBeCloseTo(2, 5);
    expect(result.avgCostPer100KmCents).toBeNull();
    expect(result.monthlyCostHistory.map((p) => p.value)).toEqual([100]);
  });
});
