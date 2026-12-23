import { expect, it } from "vitest";
import { expensesToCsv } from "@/lib/export/backup";

it("writes text cells that neither run as a formula nor break the row", () => {
  const row = expensesToCsv(
    [{ occurredAt: new Date("2026-01-02T00:00:00Z"), category: "OTHER", amountCents: BigInt(500), currency: "EUR", description: "=1+1", vehicleId: "v" }],
    new Map([["v", 'The "Bus"']]),
  ).split("\n")[1];
  expect(row).toBe('2026-01-02,OTHER,5.00,"EUR","The ""Bus""","\'=1+1"');
});

it("holds up when a spreadsheet splits the file at semicolons", () => {
  const csv = (description: string) =>
    expensesToCsv(
      [{ occurredAt: new Date("2026-01-02T00:00:00Z"), category: "OTHER", amountCents: BigInt(500), currency: "EUR", description, vehicleId: "v" }],
      new Map([["v", "Bus;@x"]]),
    );
  for (const text of ["x;=1+1;y", "x; =1+1", 'x;"=1+1"', "x\n=1+1", "x\r\n+1", "x;\n-1", "=1;=2;=3"]) {
    const cells = csv(text).split(/[;\r\n]/).map((cell) => cell.replace(/^["\s]+/, ""));
    expect(cells.filter((cell) => /^[=+\-@]/.test(cell))).toEqual([]);
  }
  expect(csv("Oil; filter = 2 pcs - ok")).toContain('"Oil; filter = 2 pcs - ok"');
});
