import { expect, it } from "vitest";
import { parseFormDistanceToKm } from "./distance";

it("keeps a negative entry negative, so that validation rejects it instead of saving 0", () => {
  expect(parseFormDistanceToKm("-5", "km")).toBe(-5);
  expect(parseFormDistanceToKm("100", "mi")).toBe(161);
  expect(parseFormDistanceToKm("", "km")).toBeUndefined();
});
