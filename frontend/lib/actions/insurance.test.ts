import { beforeEach, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn(async () => ({ id: "p1" })));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "u1" }));
vi.mock("@/lib/repositories/insurance", () => ({ createInsurancePolicy: create }));

vi.mock("@/lib/repositories/preferences", () => ({
  findPreferencesForUser: async () => ({ currency: "EUR" }),
}));

import { saveInsuranceAction } from "./insurance";

const policy = (startDate: string, endDate: string) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ provider: "A", premiumEuros: "100", startDate, endDate })) {
    data.set(key, value);
  }
  return saveInsuranceAction("v1", null, data);
};

beforeEach(() => create.mockClear());

it("refuses a policy that ends before it starts", async () => {
  await expect(policy("2026-05-01", "2026-04-30")).resolves.toEqual({ ok: false, error: "endBeforeStart" });
  expect(create).not.toHaveBeenCalled();
  await expect(policy("2026-05-01", "2027-04-30")).resolves.toEqual({ ok: true });
});
