import { expect, it, vi } from "vitest";

const upsert = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ id: "i1" })));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "u1" }));
vi.mock("@/lib/repositories/inspections", () => ({ upsertInspection: upsert, deleteInspection: vi.fn() }));

import { saveInspectionAction } from "./inspections";

const save = (reminderWeeksBefore: string) => {
  const data = new FormData();
  data.set("type", "HU");
  data.set("nextDueAt", "2027-01-01");
  data.set("reminderWeeksBefore", reminderWeeksBefore);
  return saveInspectionAction("v1", null, data);
};

it("accepts 1 to 52 whole weeks and falls back to 4", async () => {
  for (const weeks of ["0", "-5", "53", "1.5", "abc"]) {
    expect(await save(weeks)).toEqual({ ok: false, error: "reminderWeeksInvalid" });
  }
  expect(upsert).not.toHaveBeenCalled();
  for (const weeks of ["1", "52", ""]) expect(await save(weeks)).toEqual({ ok: true });
  expect(upsert.mock.calls.map((call) => (call[2] as { reminderWeeksBefore: number }).reminderWeeksBefore)).toEqual([1, 52, 4]);
});
