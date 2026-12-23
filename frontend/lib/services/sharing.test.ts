import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => current.userId }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

vi.setConfig({ testTimeout: 30_000 });

const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-sharing-"));
const databaseUrl = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;
const today = new Date().toISOString().slice(0, 10);

type Role = "owner" | "editor" | "viewer" | "stranger";
const ROLES: Role[] = ["owner", "editor", "viewer", "stranger"];
const users = {} as Record<Role, string>;

let prisma: typeof import("@/lib/prisma").prisma;
let expenses: typeof import("./expenses");
let fuel: typeof import("./fuel");
let maintenance: typeof import("./maintenance");
let vehicles: typeof import("@/lib/repositories/vehicles");
let schedules: typeof import("@/lib/repositories/maintenance");
let documents: typeof import("@/lib/repositories/documents");
let access: typeof import("@/lib/vehicles/access");
let sharing: typeof import("@/lib/actions/sharing");
let vehicleId: string;
let scheduleId: string;
let recordId: string;

beforeAll(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });
  vi.stubEnv("DATABASE_URL", databaseUrl);
  ({ prisma } = await import("@/lib/prisma"));
  [expenses, fuel, maintenance, vehicles, schedules, documents, access, sharing] = await Promise.all([
    import("./expenses"),
    import("./fuel"),
    import("./maintenance"),
    import("@/lib/repositories/vehicles"),
    import("@/lib/repositories/maintenance"),
    import("@/lib/repositories/documents"),
    import("@/lib/vehicles/access"),
    import("@/lib/actions/sharing"),
  ]);
});

afterAll(async () => {
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} // Windows may still hold the database file
});

beforeEach(async () => {
  await prisma.vehicle.deleteMany();
  await prisma.document.deleteMany();
  await prisma.user.deleteMany();
  for (const username of ROLES) {
    const user = await prisma.user.create({
      data: { username, email: `${username}@example.test`, passwordHash: "x", preferences: { create: {} } },
    });
    users[username] = user.id;
  }
  const vehicle = await prisma.vehicle.create({
    data: {
      ownerUserId: users.owner,
      make: "VW",
      model: "Golf",
      currentOdometerKm: 50_000,
      shares: {
        create: [
          { userId: users.editor, role: "EDITOR" },
          { userId: users.viewer, role: "VIEWER" },
        ],
      },
      expenses: {
        create: { category: "OTHER", occurredAt: new Date(today), amountCents: BigInt(500), createdByUserId: users.owner },
      },
      fuelEntries: {
        create: { filledAt: new Date(today), totalCostCents: BigInt(600), createdByUserId: users.owner },
      },
    },
  });
  vehicleId = vehicle.id;
  const schedule = await prisma.vehicleMaintenanceSchedule.create({
    data: {
      vehicleId,
      customName: "Oil",
      category: "ENGINE",
      intervalMonths: 1,
      lastPerformedAt: new Date("2020-01-01"),
      nextDueAt: new Date("2020-02-01"),
      // Stale on purpose: only the owner's own visit may correct it.
      dueStatus: "OK",
    },
  });
  scheduleId = schedule.id;
  const record = await prisma.maintenanceRecord.create({
    data: { vehicleId, scheduleId, performedAt: new Date("2020-01-01"), costCents: BigInt(0), createdByUserId: users.owner },
  });
  recordId = record.id;
});

const as = (role: Role) => {
  current.userId = users[role];
};
const storedStatus = async () =>
  (await prisma.vehicleMaintenanceSchedule.findUniqueOrThrow({ where: { id: scheduleId } })).dueStatus;

describe.each(["owner", "editor", "viewer"] as const)("%s", (role) => {
  it("sees expenses, fill-ups, maintenance and history", async () => {
    as(role);
    expect((await expenses.getExpensesPageData()).expenses).toHaveLength(1);
    expect((await fuel.getFuelPageData(vehicleId)).entries).toHaveLength(1);
    expect((await maintenance.getMaintenancePageData("en")).schedules).toHaveLength(1);
    expect((await maintenance.getScheduleDetailData(scheduleId, "en"))?.records).toHaveLength(1);
    const history = await maintenance.getHistoryPageData("en", { vehicleId });
    expect(history.events.map((event) => event.kind).sort()).toEqual(["fuel", "maintenance"]);
    expect(history.editableVehicleIds).toEqual(role === "viewer" ? [] : [vehicleId]);
  });
});

it("strangers see nothing", async () => {
  as("stranger");
  expect((await expenses.getExpensesPageData(vehicleId)).expenses).toEqual([]);
  expect((await fuel.getFuelPageData(vehicleId)).entries).toEqual([]);
  expect((await maintenance.getMaintenancePageData("en")).schedules).toEqual([]);
  expect(await maintenance.getScheduleDetailData(scheduleId, "en")).toBeNull();
  expect((await maintenance.getHistoryPageData("en", { vehicleId })).events).toEqual([]);
});

const WRITES: Record<string, () => Promise<unknown>> = {
  "create an expense": () =>
    expenses.createExpense({ vehicleId, category: "OTHER", occurredAt: today, amountCents: 100 } as never),
  "delete an expense": async () =>
    expenses.deleteExpense((await prisma.expense.findFirstOrThrow({ where: { vehicleId } })).id),
  "create a fill-up": () =>
    fuel.createFuelEntry({ vehicleId, filledAt: today, totalCostCents: 100 } as never),
  "delete a fill-up": async () =>
    fuel.deleteFuelEntry((await prisma.fuelEntry.findFirstOrThrow({ where: { vehicleId } })).id),
  "create a schedule": () =>
    maintenance.createMaintenanceSchedule({ vehicleId, customName: "x", intervalMonths: 3 } as never),
  "change a schedule": () => maintenance.updateMaintenanceSchedule({ scheduleId, intervalMonths: 3 } as never),
  "remove a schedule": () => maintenance.deleteMaintenanceSchedule(scheduleId),
  "log a service": () => maintenance.logMaintenanceService({ scheduleId, performedAt: today } as never),
  "change a service": () => maintenance.updateMaintenanceRecord({ recordId, performedAt: today } as never),
  "delete a service": () => maintenance.deleteMaintenanceRecordEntry(recordId),
  "save default parts": () => maintenance.saveScheduleItemDefaults({ scheduleId, items: [] }),
  "clear default parts": () => maintenance.clearScheduleItemDefaults(scheduleId),
  "set up a warning": () => maintenance.applyWarningSetup({ scheduleId, action: "unknown" } as never),
};

describe.each(Object.entries(WRITES))("to %s", (_name, write) => {
  it.each(["owner", "editor"] as const)("%s is allowed", async (role) => {
    as(role);
    await write();
  });
  it.each(["viewer", "stranger"] as const)("%s is refused", async (role) => {
    as(role);
    await expect(write()).rejects.toThrow(/not.found/i);
  });
});

describe("the stored due status", () => {
  it.each(["editor", "viewer", "stranger"] as const)("stays untouched when %s looks", async (role) => {
    as(role);
    const data = await maintenance.getScheduleDetailData(scheduleId, "en");
    if (role !== "stranger") expect(data?.schedule.dueStatus).toBe("OVERDUE");
    await maintenance.getMaintenancePageData("en");
    expect(await storedStatus()).toBe("OK");
  });

  it("follows the owner's thresholds after an editor's change", async () => {
    await prisma.userPreferences.update({
      where: { userId: users.owner },
      data: { maintenanceDueSoonDays: 60 },
    });
    as("editor");
    await maintenance.logMaintenanceService({ scheduleId, performedAt: today } as never);
    expect(await storedStatus()).toBe("DUE_SOON");
  });
});

it("due maintenance is announced to owner and editors only", async () => {
  const announced = async (role: Role) =>
    (await schedules.getUpcomingSchedulesForOwner(users[role], "en", 30, access.vehicleEditWhere(users[role]))).length;
  expect(await Promise.all(ROLES.map(announced))).toEqual([1, 1, 0, 0]);
});

it("the dashboard counts own vehicles only", async () => {
  expect(await schedules.getUpcomingSchedulesForOwner(users.editor, "en")).toEqual([]);
});

it("vehicle options tell what the user may do", async () => {
  const rights = async (role: Role) =>
    (await vehicles.listVehicleOptions(users[role])).map(({ isOwner, canEdit }) => [isOwner, canEdit]);
  expect(await Promise.all(ROLES.map(rights))).toEqual([
    [[true, true]],
    [[false, true]],
    [[false, false]],
    [],
  ]);
});

describe("files", () => {
  const add = (purpose: "RECEIPT" | "VEHICLE_IMAGE", uploader: Role, onVehicle = true) =>
    prisma.document.create({
      data: {
        vehicleId: onVehicle ? vehicleId : null,
        uploadedByUserId: users[uploader],
        purpose,
        originalFilename: "a",
        storageKey: `${purpose}-${uploader}-${onVehicle}`,
        mimeType: "image/png",
        sizeBytes: BigInt(1),
      },
    });
  const visibleTo = async (id: string) =>
    (
      await Promise.all(
        ROLES.map(async (role) => ((await documents.findAccessibleDocument(id, users[role])) ? role : [])),
      )
    ).flat();

  it("receipts stay private, photos are shared", async () => {
    expect(await visibleTo((await add("RECEIPT", "owner")).id)).toEqual(["owner"]);
    expect(await visibleTo((await add("VEHICLE_IMAGE", "owner")).id)).toEqual(["owner", "editor", "viewer"]);
  });

  it("a former editor loses the photo they uploaded, but keeps own files", async () => {
    const photo = await add("VEHICLE_IMAGE", "editor");
    const own = await add("VEHICLE_IMAGE", "editor", false);
    await prisma.vehicleShare.deleteMany({ where: { userId: users.editor } });
    expect(await visibleTo(photo.id)).toEqual(["owner", "viewer"]);
    expect(await documents.softDeleteDocument(photo.id, users.editor)).toBeNull();
    expect(await visibleTo(own.id)).toEqual(["editor"]);
  });
});

it.each(["ADMIN", "toString", ""])("refuses to share with the unknown role %j", async (role) => {
  as("owner");
  const form = new FormData();
  form.set("username", "stranger");
  form.set("role", role);
  expect(await sharing.shareVehicleAction(vehicleId, null, form)).toEqual({ ok: false, error: "unknown" });
  expect(await prisma.vehicleShare.count()).toBe(2);
});

it("lets editors change fill-ups and expenses, viewers and strangers not", async () => {
  const fillUp = await prisma.fuelEntry.findFirstOrThrow();
  const expense = await prisma.expense.findFirstOrThrow();
  const changeFuel = (target = vehicleId) =>
    fuel.updateFuelEntry(fillUp.id, { vehicleId: target, filledAt: today, totalCostCents: 700 });
  const changeExpense = () =>
    expenses.updateExpense(expense.id, {
      vehicleId,
      category: "OTHER",
      occurredAt: today,
      amountCents: 800,
    });

  for (const role of ["viewer", "stranger"] as const) {
    as(role);
    await expect(changeFuel()).rejects.toThrow();
    await expect(changeExpense()).rejects.toThrow();
  }

  as("editor");
  await changeFuel();
  await changeExpense();
  expect(Number((await prisma.fuelEntry.findFirstOrThrow()).totalCostCents)).toBe(700);
  expect(Number((await prisma.expense.findFirstOrThrow()).amountCents)).toBe(800);

  const foreign = await prisma.vehicle.create({ data: { ownerUserId: users.stranger } });
  await expect(changeFuel(foreign.id)).rejects.toThrow();
});
