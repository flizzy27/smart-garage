import { describe, expect, it } from "vitest";
import { computeOdometerAnalytics } from "@/lib/fuel/odometer-analytics";
import type { SerializedOdometerLog } from "@/lib/repositories/odometer";

function log(
  id: string,
  vehicleId: string,
  odometerKm: number,
  recordedAt: string,
): SerializedOdometerLog {
  return {
    id,
    vehicleId,
    vehicleName: vehicleId,
    odometerKm,
    recordedAt: new Date(recordedAt).toISOString(),
    source: "manual",
    note: null,
  };
}

describe("computeOdometerAnalytics", () => {
  it("returns an empty result for no readings", () => {
    const result = computeOdometerAnalytics([]);
    expect(result.totalEntries).toBe(0);
    expect(result.avgKmPerDay).toBeNull();
    expect(result.readingHistory).toEqual([]);
  });

  it("derives distance and daily average from consecutive readings", () => {
    const result = computeOdometerAnalytics([
      log("a", "v1", 10_000, "2026-01-01"),
      log("b", "v1", 10_300, "2026-01-11"),
    ]);

    expect(result.trackedDistanceKm).toBe(300);
    expect(result.avgKmPerDay).toBeCloseTo(30, 5);
    expect(result.projectedAnnualKm).toBeCloseTo(30 * 365, 5);
    expect(result.latestReadingKm).toBe(10_300);
  });

  it("never subtracts one vehicle's odometer from another's", () => {
    // Without per-vehicle grouping this would report a 90,000 km "trip".
    const result = computeOdometerAnalytics([
      log("a", "v1", 10_000, "2026-01-01"),
      log("b", "v2", 100_000, "2026-01-02"),
      log("c", "v1", 10_100, "2026-01-03"),
    ]);

    expect(result.trackedDistanceKm).toBe(100);
    expect(result.segments).toHaveLength(1);
  });

  it("ignores a mistyped reading, too high or too low", () => {
    for (const typo of [100_000, 1_000]) {
      const result = computeOdometerAnalytics([
        log("a", "v1", 10_000, "2026-01-01"),
        log("b", "v1", typo, "2026-01-02"),
        log("c", "v1", 10_500, "2026-01-03"),
      ]);
      expect(result.trackedDistanceKm).toBe(500);
    }
  });

  it("carries on after the instrument cluster was replaced", () => {
    const result = computeOdometerAnalytics([
      log("a", "v1", 100_000, "2026-01-01"),
      log("b", "v1", 0, "2026-01-02"),
      log("c", "v1", 500, "2026-01-03"),
    ]);
    expect(result.trackedDistanceKm).toBe(500);
  });

  it("counts the time the car stood still", () => {
    const result = computeOdometerAnalytics([
      log("a", "v1", 10_000, "2026-01-01"),
      log("b", "v1", 11_000, "2026-01-31"),
      log("c", "v1", 11_000, "2026-07-20"),
    ]);
    expect(result.projectedAnnualKm).toBeCloseTo((1_000 / 200) * 365, 5);
  });

  it("adds up the annual distance of several vehicles", () => {
    const result = computeOdometerAnalytics([
      log("a", "v1", 0, "2026-01-01"),
      log("b", "v1", 1_000, "2026-01-11"),
      log("c", "v2", 0, "2026-01-01"),
      log("d", "v2", 1_000, "2026-01-11"),
    ]);
    expect(result.avgKmPerDay).toBeCloseTo(200, 5);
  });

  it("aggregates distance per calendar month", () => {
    const result = computeOdometerAnalytics([
      log("a", "v1", 1_000, "2026-01-01"),
      log("b", "v1", 1_500, "2026-01-20"),
      log("c", "v1", 2_000, "2026-02-10"),
    ]);

    expect(result.monthlyDistanceHistory).toEqual([
      { label: "2026-01", value: 500, date: "2026-01-01" },
      { label: "2026-02", value: 500, date: "2026-02-01" },
    ]);
  });
});
