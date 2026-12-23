import { describe, expect, it } from "vitest";
import { daysUntil, nextRenewal, toDeadlines } from "./deadlines";

const day = (value: string) => new Date(`${value}T00:00:00Z`);
const iso = (value: Date) => value.toISOString().slice(0, 10);

describe("nextRenewal", () => {
  it.each([
    ["2027-01-01", "2026-12-23", "2027-01-01"],
    ["2026-12-23", "2026-12-23", "2026-12-23"],
    ["2026-12-22", "2026-12-23", "2027-12-22"],
    ["2019-06-30", "2026-12-23", "2027-06-30"],
    ["2024-02-29", "2026-12-23", "2027-02-28"],
    ["2024-02-29", "2027-03-01", "2028-02-29"],
  ])("moves an end on %s to the next anniversary from %s", (end, today, expected) => {
    expect(iso(nextRenewal(day(end), today))).toBe(expected);
  });
});

it("counts calendar days", () => {
  expect(daysUntil(day("2026-12-24"), "2026-12-23")).toBe(1);
  expect(daysUntil(day("2026-12-22"), "2026-12-23")).toBe(-1);
});

it("only keeps the newest policy per vehicle and kind of cover", () => {
  const policy = (id: string, vehicleId: string, coverageType: "LIABILITY" | "FULL", start: string) => ({
    id, vehicleId, coverageType, provider: id, autoRenew: true, reminderWeeksBefore: 8,
    startDate: day(start), endDate: day("2027-01-01"), reminderDeliveries: [],
    vehicle: { id: vehicleId, make: null, model: null, licensePlate: null },
  });
  const deadlines = toDeadlines([], [
    policy("new", "a", "FULL", "2026-01-01"),
    policy("old", "a", "FULL", "2025-01-01"),
    policy("other-cover", "a", "LIABILITY", "2020-01-01"),
    policy("other-vehicle", "b", "FULL", "2019-01-01"),
  ], "2026-12-23");
  expect(deadlines.map((deadline) => deadline.id).sort()).toEqual([
    "new", "other-cover", "other-vehicle",
  ]);
});
