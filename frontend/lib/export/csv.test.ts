import { expect, it } from "vitest";
import { expensesToCsv } from "@/lib/export/backup";

it("writes text cells that neither run as a formula nor break the row", () => {
  const row = expensesToCsv(
    [{ occurredAt: new Date("2026-01-02T00:00:00Z"), category: "OTHER", amountCents: BigInt(500), currency: "EUR", description: "=1+1", vehicleId: "v" }],
    new Map([["v", 'The "Bus"']]),
  ).split("\n")[1];
  expect(row).toBe('2026-01-02,OTHER,5.00,"EUR","The ""Bus""","\'=1+1"');
});
