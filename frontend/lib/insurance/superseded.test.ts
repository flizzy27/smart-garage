import { expect, it } from "vitest";
import { isSupersededPolicy } from "./superseded";

const policy = (start: string, end: string, vehicleId = "golf") => ({
  vehicleId,
  startDate: new Date(`${start}T00:00:00Z`),
  endDate: new Date(`${end}T00:00:00Z`),
});
const old = policy("2025-01-01", "2025-12-31");

it.each([
  ["starts the day after its end", policy("2026-01-01", "2026-12-31"), true],
  ["starts on its last day", policy("2025-12-31", "2026-12-31"), true],
  ["starts long after its end", policy("2099-01-01", "2099-12-31"), true],
  ["runs in the same period", policy("2025-01-01", "2025-12-31"), false],
  ["starts before its end was corrected", policy("2025-07-01", "2026-06-30"), false],
  ["ended before", policy("2024-01-01", "2024-12-31"), false],
  ["belongs to another vehicle", policy("2026-01-01", "2026-12-31", "polo"), false],
])("a policy is superseded or not when another one %s", (_case, other, expected) => {
  expect(isSupersededPolicy(old, [old, other])).toBe(expected);
});

it("keeps the newer policy and one-day policies on the same day", () => {
  const next = policy("2026-01-01", "2026-12-31");
  expect(isSupersededPolicy(next, [old, next])).toBe(false);
  const day = policy("2026-01-01", "2026-01-01");
  expect(isSupersededPolicy(day, [day, { ...day }])).toBe(false);
});
