import { describe, expect, it } from "vitest";
import { formDistanceValue, parseFormDistanceToKm } from "@/lib/regional/distance";
import { createFuelEntrySchema } from "@/lib/validations/fuel";
import { optionalEuroAmountSchema } from "@/lib/validations/money";

describe("amounts", () => {
  it.each([
    ["45,3", 4_530],
    ["45.30", 4_530],
    [" 12 ", 1_200],
    ["", undefined],
  ])("reads %j", (raw, cents) => {
    expect(optionalEuroAmountSchema.parse(raw)).toBe(cents);
  });

  it.each(["1.234,50", "12abc", "-5", "abc"])("refuses %j instead of guessing", (raw) => {
    expect(optionalEuroAmountSchema.safeParse(raw).success).toBe(false);
  });
});

describe("distances", () => {
  it("keeps the stored kilometres when the miles were not changed", () => {
    for (let km = 50_000; km < 50_100; km += 1) {
      const shown = String(formDistanceValue(km, "mi"));
      expect(parseFormDistanceToKm(shown, "mi", String(km))).toBe(km);
    }
    expect(parseFormDistanceToKm("31070", "mi", "50000")).toBe(50_002);
    expect(parseFormDistanceToKm("31069", "mi", "")).toBe(50_001);
    expect(parseFormDistanceToKm("", "mi", "50000")).toBeUndefined();
  });

  it("refuses a reading the database cannot store", () => {
    const entry = { vehicleId: "v", filledAt: "2026-12-01", totalCostCents: "5" };
    expect(createFuelEntrySchema.safeParse({ ...entry, odometerKm: 9_999_999_999 }).success).toBe(false);
    expect(createFuelEntrySchema.safeParse({ ...entry, odometerKm: 999_999 }).success).toBe(true);
  });
});
