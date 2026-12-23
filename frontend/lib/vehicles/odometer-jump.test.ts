import { describe, expect, it } from "vitest";
import { odometerJump } from "@/lib/vehicles/odometer-jump";

describe("odometerJump", () => {
  it.each([
    [505_000, 50_000, true, "high"],
    [505_000, 50_000, false, "high"],
    [50_600, 50_000, true, null],
    [50_000, 50_000, true, null],
    [5_050, 50_000, true, "low"],
    [40_000, 50_000, false, null],
    [120_000, 0, true, null],
    [undefined, 50_000, true, null],
  ] as const)("%s after %s (today: %s) is %s", (entered, current, isToday, expected) => {
    expect(odometerJump(entered, current, isToday)).toBe(expected);
  });
});
