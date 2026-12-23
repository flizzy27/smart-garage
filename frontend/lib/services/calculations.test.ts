import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "u1" }));
vi.mock("@/lib/services/notifications", () => ({
  notifyMaintenanceLogged: async () => {},
  notifyExpenseAdded: async () => {},
}));

const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-calc-"));
const databaseUrl = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

let prisma: typeof import("@/lib/prisma").prisma;
let maintenance: typeof import("@/lib/services/maintenance");
let fuel: typeof import("@/lib/services/fuel");
let odometer: typeof import("@/lib/services/odometer");

beforeAll(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe" },
  );
  vi.stubEnv("DATABASE_URL", databaseUrl);
  ({ prisma } = await import("@/lib/prisma"));
  maintenance = await import("@/lib/services/maintenance");
  fuel = await import("@/lib/services/fuel");
  odometer = await import("@/lib/services/odometer");
});

afterAll(async () => {
  vi.useRealTimers();
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} // Windows may still hold the database file
});

const NOW = new Date("2026-12-23T12:00:00Z");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  await prisma.vehicle.deleteMany();
  await prisma.user.deleteMany();
  await prisma.user.create({ data: { id: "u1", username: "u1", email: "u1@example.test", passwordHash: "x" } });
  await prisma.vehicle.create({
    data: { id: "v1", ownerUserId: "u1", make: "VW", currentOdometerKm: 50_000 },
  });
});

const currentKm = async () =>
  (await prisma.vehicle.findUniqueOrThrow({ where: { id: "v1" } })).currentOdometerKm;

async function schedule(input: { intervalKm?: number; intervalMonths?: number; vehicleId?: string } = {}) {
  return maintenance.createMaintenanceSchedule({
    vehicleId: "v1",
    customName: "Oil",
    intervalKm: 15_000,
    intervalMonths: 12,
    ...input,
  } as Parameters<typeof maintenance.createMaintenanceSchedule>[0]);
}

const log = (scheduleId: string, performedAt: string, rest: { odometerKm?: number; costCents?: number } = {}) =>
  maintenance.logMaintenanceService({ scheduleId, performedAt, ...rest } as Parameters<
    typeof maintenance.logMaintenanceService
  >[0]);

const detail = async (id: string) => (await maintenance.getScheduleDetailData(id, "en"))!.schedule;

describe("due dates", () => {
  it("counts from the start of the schedule while no service is known", async () => {
    const id = await schedule();
    expect(await detail(id)).toMatchObject({ dueStatus: "OK", dueInKm: 15_000 });

    vi.setSystemTime(new Date("2028-01-10T12:00:00Z"));
    expect((await detail(id)).dueStatus).toBe("OVERDUE");
  });

  it("counts the distance from the start of the schedule", async () => {
    const id = await schedule({ intervalMonths: undefined });
    await prisma.vehicle.update({ where: { id: "v1" }, data: { currentOdometerKm: 66_000 } });
    expect(await detail(id)).toMatchObject({ dueStatus: "OVERDUE", dueInKm: -1_000 });
  });

  it("does not let a back-dated service without a reading replace a newer one", async () => {
    const id = await schedule();
    await log(id, "2026-11-01", { odometerKm: 49_000 });
    await log(id, "2023-01-10");

    expect(await detail(id)).toMatchObject({
      dueStatus: "OK",
      lastPerformedAt: "2026-11-01T00:00:00.000Z",
      lastOdometerKm: 49_000,
    });
    const old = await prisma.maintenanceRecord.findFirstOrThrow({
      where: { performedAt: new Date("2023-01-10") },
    });
    expect(old.odometerKm).toBeNull();
  });

  it("takes today's odometer for a service logged today without a reading", async () => {
    const id = await schedule();
    await log(id, "2026-12-23");
    expect((await detail(id)).lastOdometerKm).toBe(50_000);
  });

  it("clears an overdue service even when the reading was left out", async () => {
    const id = await schedule();
    await log(id, "2024-01-10", { odometerKm: 30_000 });
    expect((await detail(id)).dueStatus).toBe("OVERDUE");

    await fuel.createFuelEntry({
      vehicleId: "v1",
      filledAt: "2026-12-01",
      odometerKm: 49_500,
      totalCostCents: 5_000,
    } as Parameters<typeof fuel.createFuelEntry>[0]);
    await log(id, "2026-12-10");
    expect(await detail(id)).toMatchObject({ dueStatus: "OK", dueInKm: 14_500, lastOdometerKm: null });
  });

  it("forgets the last service when its only record is deleted", async () => {
    const id = await schedule();
    const recordId = await log(id, "2024-01-10", { odometerKm: 30_000 });
    await maintenance.deleteMaintenanceRecordEntry(recordId);

    expect(await detail(id)).toMatchObject({
      dueStatus: "OK",
      lastPerformedAt: null,
      lastOdometerKm: null,
    });
  });

  it("can remove an interval", async () => {
    const id = await schedule();
    await maintenance.updateMaintenanceSchedule({
      scheduleId: id,
      intervalKm: null,
      estimatedCostCents: undefined,
    });
    expect(await detail(id)).toMatchObject({ intervalKm: null, dueInKm: null, nextDueOdometerKm: null });
  });
});

describe("maintenance costs", () => {
  const update = (recordId: string, rest: { costCents: number; performedAt?: string }) =>
    maintenance.updateMaintenanceRecord({
      recordId,
      performedAt: "2026-12-01",
      ...rest,
    } as Parameters<typeof maintenance.updateMaintenanceRecord>[0]);

  it("keeps the linked expense in step with the record", async () => {
    const recordId = await log(await schedule(), "2026-12-01", { costCents: 50_000 });

    await update(recordId, { costCents: 5_000, performedAt: "2026-11-15" });
    const expenses = await prisma.expense.findMany();
    expect(expenses).toHaveLength(1);
    expect(expenses[0]).toMatchObject({ amountCents: BigInt(5_000), occurredAt: new Date("2026-11-15") });

    await update(recordId, { costCents: 0 });
    expect(await prisma.expense.count()).toBe(0);

    await update(recordId, { costCents: 7_000 });
    expect(await prisma.expense.findFirst()).toMatchObject({
      amountCents: BigInt(7_000),
      maintenanceRecordId: recordId,
      category: "MAINTENANCE",
    });
  });

  it("does not bring back an expense the user deleted", async () => {
    const recordId = await log(await schedule(), "2026-12-01", { costCents: 50_000 });
    await prisma.expense.deleteMany();
    await update(recordId, { costCents: 50_000 });
    expect(await prisma.expense.count()).toBe(0);
  });

  it("never relabels an amount with another currency", async () => {
    const id = await schedule();
    await prisma.vehicleMaintenanceSchedule.update({ where: { id }, data: { currency: "USD" } });
    const recordId = await log(id, "2026-12-01", { costCents: 30_000 });

    await maintenance.updateMaintenanceRecord({
      recordId,
      performedAt: "2026-12-01",
      costCents: 30_000,
      currency: "EUR",
      vendorName: "Garage",
    });
    await maintenance.updateMaintenanceSchedule({ scheduleId: id, currency: "EUR", estimatedCostCents: undefined });

    expect((await prisma.maintenanceRecord.findUniqueOrThrow({ where: { id: recordId } })).currency).toBe("USD");
    expect((await prisma.expense.findFirstOrThrow()).currency).toBe("USD");
    expect((await detail(id)).currency).toBe("USD");
  });
});

describe("odometer after deleting a typo", () => {
  const refuel = (odometerKm: number) =>
    fuel.createFuelEntry({
      vehicleId: "v1",
      filledAt: "2026-12-20",
      odometerKm,
      totalCostCents: 5_000,
    } as Parameters<typeof fuel.createFuelEntry>[0]);

  it("falls back to the highest remaining reading", async () => {
    await refuel(50_400);
    const typo = await refuel(505_000);
    expect(await currentKm()).toBe(505_000);
    await fuel.deleteFuelEntry(typo);
    expect(await currentKm()).toBe(50_400);
  });

  it("works for the odometer log and for services", async () => {
    await refuel(50_400);
    await odometer.logOdometerReading({ vehicleId: "v1", odometerKm: 500_000 });
    const logged = await prisma.odometerLog.findFirstOrThrow();
    await odometer.deleteOdometerReading(logged.id);
    expect(await currentKm()).toBe(50_400);

    const recordId = await log(await schedule(), "2026-12-20", { odometerKm: 510_000 });
    await maintenance.deleteMaintenanceRecordEntry(recordId);
    expect(await currentKm()).toBe(50_400);
  });

  it("falls back to the reading the schedules started with", async () => {
    await schedule();
    await fuel.deleteFuelEntry(await refuel(505_000));
    expect(await currentKm()).toBe(50_000);
  });

  it("leaves a newer reading alone", async () => {
    const id = await refuel(50_400);
    await prisma.vehicle.update({ where: { id: "v1" }, data: { currentOdometerKm: 51_000 } });
    await fuel.deleteFuelEntry(id);
    expect(await currentKm()).toBe(51_000);
  });
});

describe("editing entries", () => {
  type FuelInput = Parameters<typeof fuel.createFuelEntry>[0];
  const fillUp = (rest: Partial<FuelInput>) =>
    ({ vehicleId: "v1", filledAt: "2026-12-20", totalCostCents: 5_000, ...rest }) as FuelInput;

  it("corrects a fill-up together with the odometer and keeps its currency", async () => {
    await fuel.createFuelEntry(fillUp({ odometerKm: 50_400 }));
    const id = await fuel.createFuelEntry(fillUp({ odometerKm: 505_000, currency: "USD" }));
    await fuel.updateFuelEntry(
      id,
      fillUp({ odometerKm: 50_500, currency: "EUR", isFullTank: false, missedPrevious: true, liters: 30 }),
    );
    expect(await prisma.fuelEntry.findUniqueOrThrow({ where: { id } })).toMatchObject({
      odometerKm: 50_500,
      currency: "USD",
      isFullTank: false,
      missedPrevious: true,
      liters: 30,
    });
    expect(await currentKm()).toBe(50_500);
  });

  it("moves a fill-up to another own vehicle, but not to someone else's", async () => {
    await prisma.user.create({
      data: { id: "u2", username: "u2", email: "u2@example.test", passwordHash: "x" },
    });
    await prisma.vehicle.createMany({
      data: [
        { id: "own", ownerUserId: "u1", currentOdometerKm: 100 },
        { id: "foreign", ownerUserId: "u2", currentOdometerKm: 100 },
      ],
    });
    const id = await fuel.createFuelEntry(fillUp({ odometerKm: 50_400 }));
    await expect(fuel.updateFuelEntry(id, fillUp({ vehicleId: "foreign" }))).rejects.toThrow("VEHICLE_NOT_FOUND");
    await fuel.updateFuelEntry(id, fillUp({ vehicleId: "own", odometerKm: 200 }));
    expect((await prisma.vehicle.findUniqueOrThrow({ where: { id: "own" } })).currentOdometerKm).toBe(200);
  });

  it("does not touch entries of other users", async () => {
    await prisma.user.create({
      data: { id: "u2", username: "u2", email: "u2@example.test", passwordHash: "x" },
    });
    await prisma.vehicle.create({ data: { id: "foreign", ownerUserId: "u2" } });
    const entry = await prisma.fuelEntry.create({
      data: { vehicleId: "foreign", filledAt: NOW, totalCostCents: 1, createdByUserId: "u2" },
    });
    await expect(fuel.updateFuelEntry(entry.id, fillUp({}))).rejects.toThrow("FUEL_ENTRY_NOT_FOUND");
  });

  it("corrects an expense, except one that belongs to a service", async () => {
    const { createExpense, updateExpense } = await import("@/lib/services/expenses");
    type ExpenseInput = Parameters<typeof createExpense>[0];
    const input = {
      vehicleId: "v1",
      category: "TAX",
      occurredAt: "2026-12-01",
      amountCents: 10_000,
      currency: "USD",
    } as ExpenseInput;
    const id = await createExpense(input);
    await updateExpense(id, { ...input, amountCents: 1_000, currency: "EUR", description: "Tax" });
    expect(await prisma.expense.findUniqueOrThrow({ where: { id } })).toMatchObject({
      amountCents: BigInt(1_000),
      currency: "USD",
      description: "Tax",
    });

    await log(await schedule(), "2026-12-01", { costCents: 5_000 });
    const booked = await prisma.expense.findFirstOrThrow({ where: { category: "MAINTENANCE" } });
    await expect(updateExpense(booked.id, input)).rejects.toThrow("EXPENSE_FROM_SERVICE");
  });

  it("dates a quick odometer update with the user's calendar day", async () => {
    vi.setSystemTime(new Date("2026-12-23T23:30:00Z"));
    const { updateOdometerForCurrentUser } = await import("@/lib/services/vehicles");
    await updateOdometerForCurrentUser("v1", 50_100);
    expect((await prisma.odometerLog.findFirstOrThrow()).recordedAt).toEqual(new Date("2026-12-24"));
  });
});

describe("cost overview", () => {
  it("covers everything spent on the user's own vehicles, once", async () => {
    const { getCostAnalytics } = await import("@/lib/costs/analytics");
    const { createInsurancePolicy, updateInsurancePolicy } = await import("@/lib/repositories/insurance");
    await prisma.user.create({
      data: { id: "u2", username: "u2", email: "u2@example.test", passwordHash: "x" },
    });
    await prisma.vehicle.create({
      data: { id: "v2", ownerUserId: "u2", shares: { create: { userId: "u1", role: "VIEWER" } } },
    });
    const day = new Date("2026-12-01");
    const expense = { occurredAt: day, createdByUserId: "u1" };
    await prisma.expense.createMany({
      data: [
        { ...expense, vehicleId: "v1", category: "TAX", amountCents: 7_000 },
        { ...expense, vehicleId: "v1", category: "FUEL", amountCents: 8_000 },
        { ...expense, vehicleId: "v1", category: "TAX", amountCents: 500, currency: "USD" },
        { ...expense, vehicleId: "v2", category: "TAX", amountCents: 99_000, createdByUserId: "u2" },
      ],
    });
    await prisma.fuelEntry.create({
      data: { vehicleId: "v1", filledAt: day, totalCostCents: 8_000, createdByUserId: "u1" },
    });
    await prisma.vehicleModification.createMany({
      data: [
        { vehicleId: "v1", category: "STAGE_1", name: "Towbar", installedAt: day, costCents: 30_000 },
        { vehicleId: "v1", category: "STAGE_1", name: "Undated", costCents: 1_000 },
      ],
    });
    const policy = {
      provider: "A",
      premiumCents: BigInt(120_000),
      coverageType: "LIABILITY" as const,
      startDate: new Date("2026-12-01"),
      endDate: new Date("2027-11-30"),
    };
    const created = await createInsurancePolicy("v1", "u1", { ...policy, currency: "USD" });
    await updateInsurancePolicy(created!.id, "u1", { ...policy, provider: "B" });

    const own = await getCostAnalytics("u1", "en");
    expect(own.thisMonth).toEqual([
      { currency: "EUR", cents: 45_000 },
      { currency: "USD", cents: 10_500 },
    ]);
    expect(own.byVehicle.map((v) => v.vehicleId)).toEqual(["v1"]);
    expect(own.undatedModifications).toBe(1);

    expect((await getCostAnalytics("u1", "en", "v2")).thisMonth).toEqual([
      { currency: "EUR", cents: 99_000 },
    ]);
    expect((await getCostAnalytics("u2", "en", "v1")).thisMonth).toEqual([]);
  });
});

describe("the odometer the car was entered with", () => {
  const fillUp = (filledAt: string, odometerKm: number) =>
    fuel.createFuelEntry({ vehicleId: "v1", filledAt, odometerKm, totalCostCents: 0 });
  const vehicleForm = (currentOdometerKm: number) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({
      entryMode: "manual",
      make: "VW",
      model: "Golf",
      productionYear: "2020",
      distanceUnit: "km",
      currentOdometerKm: String(currentOdometerKm),
    })) {
      form.set(name, value);
    }
    return form;
  };
  const kmOf = async (id: string) =>
    (await prisma.vehicle.findUniqueOrThrow({ where: { id } })).currentOdometerKm;

  it("stays when a service at that reading is deleted, although an older one is known", async () => {
    const id = await schedule();
    await fillUp("2026-06-01", 48_000);
    const record = await log(id, "2026-12-23");
    await maintenance.deleteMaintenanceRecordEntry(record);
    expect(await currentKm()).toBe(50_000);
  });

  it("gives way when the schedule was only added after the typo", async () => {
    await fillUp("2026-06-01", 48_000);
    const typo = await fillUp("2026-12-23", 505_000);
    const id = await schedule({ intervalMonths: undefined });
    await fuel.deleteFuelEntry(typo);
    expect(await currentKm()).toBe(48_000);
    expect((await detail(id)).nextDueOdometerKm).toBe(63_000);
  });

  it("is kept as a reading for new cars, so deleting never goes below it", async () => {
    const { createVehicleForCurrentUser } = await import("@/lib/services/vehicles");
    const created = await createVehicleForCurrentUser(vehicleForm(50_000));
    if (!created.success) throw new Error(JSON.stringify(created));
    const vehicleId = created.vehicleId;
    await prisma.vehicleMaintenanceSchedule.deleteMany({ where: { vehicleId } });
    const add = (filledAt: string, odometerKm: number) =>
      fuel.createFuelEntry({ vehicleId, filledAt, odometerKm, totalCostCents: 0 });
    await add("2026-06-01", 48_000);
    await fuel.deleteFuelEntry(await add("2026-12-23", 50_000));
    expect(await kmOf(vehicleId)).toBe(50_000);
  });

  it.each(["quick update", "vehicle form"])("can be corrected with the %s", async (way) => {
    const vehicles = await import("@/lib/services/vehicles");
    const created = await vehicles.createVehicleForCurrentUser(vehicleForm(500_000));
    if (!created.success) throw new Error(JSON.stringify(created));
    const vehicleId = created.vehicleId;
    const id = await schedule({ intervalMonths: undefined, vehicleId });

    const result =
      way === "quick update"
        ? await vehicles.updateOdometerForCurrentUser(vehicleId, 50_000)
        : await vehicles.updateVehicleForCurrentUser(vehicleId, vehicleForm(50_000));
    expect(result.success).toBe(true);
    expect((await detail(id)).nextDueOdometerKm).toBe(65_000);

    // The corrected value is what a later typo falls back to.
    const typo = await fuel.createFuelEntry({
      vehicleId,
      filledAt: "2026-12-23",
      odometerKm: 510_000,
      totalCostCents: 0,
    });
    await fuel.deleteFuelEntry(typo);
    expect(await kmOf(vehicleId)).toBe(50_000);
  });
});
