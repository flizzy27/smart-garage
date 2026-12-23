import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth/api-auth", () => ({
  requireApiUser: async () => ({ ok: true, userId: auth.userId }),
}));
vi.mock("@/lib/auth/current-user", () => ({
  getCurrentUserId: async () => auth.userId,
}));

/** Runs once, while an import is writing its files. */
const duringWrite = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>) }));
vi.mock("@/lib/storage/local", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/storage/local")>();
  return {
    ...original,
    restoreStoredFile: async (key: string, content: Buffer) => {
      const run = duringWrite.run;
      duringWrite.run = null;
      await run?.();
      await original.restoreStoredFile(key, content);
    },
  };
});

type Row = Record<string, unknown>;
type Backup = Row & Record<string, Row[]>;

const frontendDir = path.resolve(__dirname, "..", "..");
const HTML = Buffer.from("<script>alert(1)</script>").toString("base64");
const DAY = new Date("2026-01-02T00:00:00Z");

let workDir: string;
let prisma: PrismaClient;
let buildUserExport: (userId: string) => Promise<unknown>;
let importUserBackup: typeof import("./backup").importUserBackup;
let storage: typeof import("@/lib/storage/local");
let alice: string;
let bob: string;

/** A backup as it comes back from disk. */
async function exportFor(userId: string): Promise<Backup> {
  return JSON.parse(JSON.stringify(await buildUserExport(userId)));
}

function emptyBackup(rows: Record<string, unknown> = {}) {
  return { format: "smart-garage-user-backup", schemaVersion: 3, vehicles: [], ...rows };
}

function storedFiles() {
  return readdirSync(path.join(workDir, "uploads"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

async function addDocument(userId: string, vehicleId: string, name: string, content = name) {
  const storageKey = `vehicles/${vehicleId}/documents/${name}.pdf`;
  await storage.restoreStoredFile(storageKey, Buffer.from(content));
  return prisma.document.create({
    data: {
      uploadedByUserId: userId,
      vehicleId,
      purpose: "VEHICLE_DOCUMENT",
      originalFilename: `${name}.pdf`,
      storageKey,
      mimeType: "application/pdf",
      sizeBytes: BigInt(content.length),
    },
  });
}

function expenseData(userId: string, vehicleId: string, description: string) {
  return {
    vehicleId,
    description,
    category: "OTHER" as const,
    occurredAt: DAY,
    amountCents: BigInt(100),
    createdByUserId: userId,
  };
}

beforeAll(async () => {
  mkdirSync(path.join(frontendDir, "data"), { recursive: true });
  workDir = mkdtempSync(path.join(frontendDir, "data", "backup-test-"));
  mkdirSync(path.join(workDir, "uploads"));
  process.env.DATABASE_URL = `file:${path.join(workDir, "test.db")}`;
  process.env.UPLOAD_DIR = path.join(workDir, "uploads");
  execFileSync(
    process.execPath,
    [
      path.join(frontendDir, "node_modules", "prisma", "build", "index.js"),
      "migrate",
      "deploy",
      "--schema",
      "prisma/schema.prisma",
    ],
    { cwd: frontendDir, env: process.env, stdio: "ignore" },
  );
  ({ prisma } = await import("@/lib/prisma"));
  ({ buildUserExport, importUserBackup } = await import("./backup"));
  storage = await import("@/lib/storage/local");
});

afterAll(async () => {
  await prisma?.$disconnect();
  try { rmSync(workDir, { recursive: true, force: true, maxRetries: 5 }); } catch {} // Windows may still hold the database file
});

beforeEach(async () => {
  rmSync(path.join(workDir, "uploads"), { recursive: true, force: true });
  mkdirSync(path.join(workDir, "uploads"));
  await prisma.document.deleteMany();
  await prisma.vehicle.deleteMany();
  await prisma.maintenanceTemplate.deleteMany();
  await prisma.user.deleteMany();
  duringWrite.run = null;
  const create = (username: string) =>
    prisma.user.create({
      data: { username, email: `${username}@example.test`, passwordHash: "x" },
    });
  alice = (await create("alice")).id;
  bob = (await create("bob")).id;
  auth.userId = alice;
});

describe("restoring a user's own backup", () => {
  it("brings back vehicles, records, links and files", async () => {
    const vehicle = await prisma.vehicle.create({
      data: { ownerUserId: alice, make: "Ford", metadata: { color: "blue" } },
    });
    const template = await prisma.maintenanceTemplate.create({
      data: { slug: "oil", category: "ENGINE", nameEn: "Oil", nameDe: "Öl" },
    });
    const schedule = await prisma.vehicleMaintenanceSchedule.create({
      data: {
        vehicleId: vehicle.id,
        templateId: template.id,
        itemDefaults: { create: { name: "Filter" } },
      },
    });
    const record = await prisma.maintenanceRecord.create({
      data: {
        vehicleId: vehicle.id,
        scheduleId: schedule.id,
        performedAt: DAY,
        createdByUserId: alice,
        items: { create: { name: "5W30" } },
      },
    });
    const expense = await prisma.expense.create({
      data: { ...expenseData(alice, vehicle.id, "oil"), maintenanceRecordId: record.id },
    });
    const document = await addDocument(alice, vehicle.id, "invoice");
    await prisma.document.update({
      where: { id: document.id },
      data: { maintenanceRecordId: record.id, expenseId: expense.id },
    });
    await prisma.note.create({
      data: {
        ownerUserId: alice,
        title: "n",
        content: "c",
        vehicleId: vehicle.id,
        maintenanceRecordId: record.id,
        tags: { create: { ownerUserId: alice, name: "tag" } },
      },
    });
    await prisma.vehicleCustomField.create({
      data: {
        userId: alice,
        label: "Tyres",
        values: { create: { vehicleId: vehicle.id, value: "205" } },
      },
    });

    const backup = await exportFor(alice);
    await prisma.expense.create({ data: expenseData(alice, vehicle.id, "after the backup") });
    const summary = await importUserBackup(alice, backup);

    expect(summary).toMatchObject({ vehicles: 1, documents: 1, skipped: 0 });
    const restored = await prisma.vehicle.findUniqueOrThrow({
      where: { id: vehicle.id },
      include: {
        maintenanceSchedules: { include: { itemDefaults: true } },
        maintenanceRecords: { include: { items: true } },
        expenses: true,
        documents: true,
        linkedNotes: { include: { tags: true } },
        customFieldValues: true,
      },
    });
    expect(restored.metadata).toEqual({ color: "blue" });
    expect(restored.maintenanceSchedules[0]).toMatchObject({ templateId: template.id });
    expect(restored.maintenanceSchedules[0].itemDefaults).toHaveLength(1);
    expect(restored.maintenanceRecords[0].scheduleId).toBe(schedule.id);
    expect(restored.maintenanceRecords[0].items).toHaveLength(1);
    expect(restored.expenses.map((row) => row.description)).toEqual(["oil"]);
    expect(restored.expenses[0].maintenanceRecordId).toBe(record.id);
    expect(restored.documents[0]).toMatchObject({
      maintenanceRecordId: record.id,
      expenseId: expense.id,
    });
    expect(restored.linkedNotes[0].maintenanceRecordId).toBe(record.id);
    expect(restored.linkedNotes[0].tags).toHaveLength(1);
    expect(restored.customFieldValues[0].value).toBe("205");
    const file = await storage.readStoredFile(restored.documents[0].storageKey);
    expect(file.toString()).toBe("invoice");
    expect(storedFiles()).toHaveLength(1);
  });

  it("works after a vehicle was deleted, also with backups written before the fix", async () => {
    const kept = await prisma.vehicle.create({ data: { ownerUserId: alice } });
    const gone = await prisma.vehicle.create({
      data: { ownerUserId: alice, deletedAt: DAY },
    });
    await prisma.expense.create({ data: expenseData(alice, kept.id, "kept") });
    const orphan = await prisma.expense.create({ data: expenseData(alice, gone.id, "gone") });
    await prisma.note.create({
      data: { ownerUserId: alice, title: "n", content: "c", vehicleId: gone.id },
    });

    const backup = await exportFor(alice);
    expect(backup.expenses.map((row) => row.description)).toEqual(["kept"]);
    backup.expenses.push({ ...orphan, amountCents: "100" });

    const summary = await importUserBackup(alice, backup);
    expect(summary).toMatchObject({ vehicles: 1, expenses: 1, notes: 1, skipped: 1 });
    expect(await prisma.expense.count()).toBe(1);
    expect((await prisma.note.findFirstOrThrow()).vehicleId).toBeNull();
  });

  it("keeps the fields added in schema version 4, and fills them in for older files", async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        ownerUserId: alice,
        maintenanceSchedules: { create: { baselineOdometerKm: 40_000 } },
        insurancePolicies: {
          create: {
            provider: "A",
            premiumCents: BigInt(1),
            startDate: DAY,
            endDate: DAY,
            reminderWeeksBefore: 12,
          },
        },
      },
    });
    const fuel = await prisma.fuelEntry.create({
      data: {
        vehicleId: vehicle.id,
        filledAt: DAY,
        totalCostCents: BigInt(5_000),
        isFullTank: false,
        missedPrevious: true,
        createdByUserId: alice,
      },
    });
    await prisma.odometerLog.create({
      data: { vehicleId: vehicle.id, odometerKm: 1, source: "initial", createdByUserId: alice },
    });
    const receipt = await addDocument(alice, vehicle.id, "receipt");
    await prisma.document.update({ where: { id: receipt.id }, data: { fuelEntryId: fuel.id } });
    await prisma.userNotificationSettings.create({
      data: {
        userId: alice,
        eventInspectionDue: false,
        eventInsuranceExpiring: false,
        pushoverLastError: "invalid token",
      },
    });
    const state = async () => ({
      schedule: (await prisma.vehicleMaintenanceSchedule.findFirstOrThrow()).baselineOdometerKm,
      policy: (await prisma.insurancePolicy.findFirstOrThrow()).reminderWeeksBefore,
      log: (await prisma.odometerLog.findFirstOrThrow()).source,
      fuel: await prisma.fuelEntry.findFirstOrThrow({
        select: { isFullTank: true, missedPrevious: true, documents: { select: { id: true } } },
      }),
      events: await prisma.userNotificationSettings.findFirstOrThrow({
        select: { eventInspectionDue: true, eventInsuranceExpiring: true },
      }),
    });

    const before = await state();
    const backup = await exportFor(alice);
    expect(backup.schemaVersion).toBe(4);
    expect(backup.notificationSettings).not.toHaveProperty("pushoverLastError");
    await prisma.vehicle.deleteMany();
    await prisma.userNotificationSettings.deleteMany();
    await importUserBackup(alice, backup);
    expect(await state()).toEqual(before);

    const older = structuredClone(backup);
    older.schemaVersion = 3 as never;
    delete (older.vehicles[0].maintenanceSchedules as Row[])[0].baselineOdometerKm;
    delete (older.vehicles[0].insurancePolicies as Row[])[0].reminderWeeksBefore;
    delete older.fuelEntries[0].isFullTank;
    delete older.fuelEntries[0].missedPrevious;
    delete older.documents[0].fuelEntryId;
    const settings = older.notificationSettings as unknown as Record<string, unknown>;
    delete settings.eventInspectionDue;
    delete settings.eventInsuranceExpiring;
    await importUserBackup(alice, older);
    expect(await state()).toEqual({
      schedule: null,
      policy: 8,
      log: "initial",
      fuel: { isFullTank: true, missedPrevious: false, documents: [] },
      events: { eventInspectionDue: true, eventInsuranceExpiring: true },
    });
  });

  it("replaces reminder periods that the forms would refuse", async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        ownerUserId: alice,
        inspections: { create: { type: "HU", nextDueAt: DAY } },
        insurancePolicies: {
          create: { provider: "A", premiumCents: BigInt(1), startDate: DAY, endDate: DAY },
        },
      },
    });
    const backup = await exportFor(alice);
    const [inspection] = backup.vehicles[0].inspections as Row[];
    const [policy] = backup.vehicles[0].insurancePolicies as Row[];
    for (const [weeks, forInspection, forPolicy] of [
      [1, 1, 1],
      [52, 52, 52],
      [0, 4, 8],
      [53, 4, 8],
      [-1, 4, 8],
      [2.5, 4, 8],
      ["x", 4, 8],
      [null, 4, 8],
    ]) {
      inspection.reminderWeeksBefore = weeks;
      policy.reminderWeeksBefore = weeks;
      await importUserBackup(alice, backup);
      const restored = await prisma.vehicle.findUniqueOrThrow({
        where: { id: vehicle.id },
        include: { inspections: true, insurancePolicies: true },
      });
      expect([
        weeks,
        restored.inspections[0].reminderWeeksBefore,
        restored.insurancePolicies[0].reminderWeeksBefore,
      ]).toEqual([weeks, forInspection, forPolicy]);
    }
  });

  it("still accepts schema version 2", async () => {
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: alice } });
    const backup = await exportFor(alice);
    backup.schemaVersion = 2 as never;
    delete backup.odometerLogs;
    delete backup.customFields;
    await expect(importUserBackup(alice, backup)).resolves.toMatchObject({ vehicles: 1 });
    expect(await prisma.vehicle.count({ where: { id: vehicle.id } })).toBe(1);
  });

  it("restores on another installation, where catalog and template ids differ", async () => {
    const template = await prisma.maintenanceTemplate.create({
      data: { slug: "oil", category: "ENGINE", nameEn: "Oil", nameDe: "Öl" },
    });
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: alice } });
    await prisma.vehicleMaintenanceSchedule.create({
      data: { vehicleId: vehicle.id, templateId: template.id },
    });
    const backup = await exportFor(alice);
    backup.vehicles[0].catalogModelYearId = "other-installation";
    backup.vehicles[0].manufacturerId = "other-installation";
    await prisma.vehicle.deleteMany();
    await prisma.maintenanceTemplate.deleteMany();
    const moved = await prisma.maintenanceTemplate.create({
      data: { slug: "oil", category: "ENGINE", nameEn: "Oil", nameDe: "Öl" },
    });

    await importUserBackup(alice, backup);
    expect((await prisma.vehicle.findFirstOrThrow()).catalogModelYearId).toBeNull();
    expect((await prisma.vehicleMaintenanceSchedule.findFirstOrThrow()).templateId).toBe(moved.id);
  });

  it("restores the background image under a new key", async () => {
    const storageKey = `users/${alice}/background.png`;
    await storage.restoreStoredFile(storageKey, Buffer.from("png"));
    await prisma.userPreferences.create({
      data: { userId: alice, backgroundImageKey: storageKey, backgroundMimeType: "image/png" },
    });
    await importUserBackup(alice, await exportFor(alice));
    const prefs = await prisma.userPreferences.findUniqueOrThrow({ where: { userId: alice } });
    expect(prefs.backgroundImageKey).not.toBe(storageKey);
    expect((await storage.readStoredFile(prefs.backgroundImageKey!)).toString()).toBe("png");
    expect(storedFiles()).toHaveLength(1);
  });

  it("keeps half steps of the background blur and corrects impossible values", async () => {
    await prisma.userPreferences.create({ data: { userId: alice, backgroundBlurPx: 4.5 } });
    const backup = await exportFor(alice);
    const preferences = backup.preferences as unknown as Row;
    for (const [inFile, expected] of [
      [4.5, 4.5],
      [0, 0],
      [999, 50],
      ["x", 8],
      [undefined, 8],
    ]) {
      preferences.backgroundBlurPx = inFile;
      await importUserBackup(alice, backup);
      const restored = await prisma.userPreferences.findUniqueOrThrow({ where: { userId: alice } });
      expect([inFile, restored.backgroundBlurPx]).toEqual([inFile, expected]);
    }
  });

  it("keeps the old data and files when the import fails", async () => {
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: alice } });
    const document = await addDocument(alice, vehicle.id, "invoice");
    const backup = await exportFor(alice);
    backup.wishlistItems = [{ title: "x", status: "NOT_A_STATUS" }];

    await expect(importUserBackup(alice, backup)).rejects.toThrow();
    const row = await prisma.document.findUniqueOrThrow({ where: { id: document.id } });
    expect(row.storageKey).toBe(document.storageKey);
    expect(storedFiles()).toEqual(["invoice.pdf"]);
  });

  it("does not touch the database when files cannot be written", async () => {
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: alice, make: "Ford" } });
    await addDocument(alice, vehicle.id, "invoice");
    const backup = await exportFor(alice);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { make: "Changed" } });
    const uploads = process.env.UPLOAD_DIR;
    // A file where the upload folder should be makes every write fail.
    process.env.UPLOAD_DIR = path.join(workDir, "test.db");
    try {
      await expect(importUserBackup(alice, backup)).rejects.toThrow();
    } finally {
      process.env.UPLOAD_DIR = uploads;
    }
    expect((await prisma.vehicle.findFirstOrThrow()).make).toBe("Changed");
    expect(storedFiles()).toEqual(["invoice.pdf"]);
  });
});

describe("backups without file contents", () => {
  it("keeps files that still exist and reports the missing ones", async () => {
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: alice } });
    const present = await addDocument(alice, vehicle.id, "present");
    const lost = await addDocument(alice, vehicle.id, "lost");
    await storage.deleteStoredFile(lost.storageKey);
    const backup = await exportFor(alice);
    for (const row of backup.documents) row.fileBase64 = null;

    for (let run = 0; run < 2; run++) {
      const summary = await importUserBackup(alice, backup);
      expect(summary).toMatchObject({ documents: 2, skipped: 0, missingFiles: 1 });
      const row = await prisma.document.findUniqueOrThrow({ where: { id: present.id } });
      expect((await storage.readStoredFile(row.storageKey)).toString()).toBe("present");
      expect(row.sizeBytes).toBe(BigInt("present".length));
      expect(storedFiles()).toEqual(["present.pdf"]);
    }
  });

  it("never picks up another user's file", async () => {
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: bob } });
    const document = await addDocument(bob, vehicle.id, "secret");
    const backup = await exportFor(bob);
    backup.documents[0].fileBase64 = null;

    expect(await importUserBackup(alice, backup)).toMatchObject({ missingFiles: 1 });
    const copy = await prisma.document.findFirstOrThrow({ where: { uploadedByUserId: alice } });
    expect(copy.storageKey).not.toBe(document.storageKey);
    expect(storedFiles()).toEqual(["secret.pdf"]);
  });

  it("reports a background image that is neither in the backup nor on disk", async () => {
    const preferences = { backgroundImageKey: `users/${alice}/background.png` };
    expect(await importUserBackup(alice, emptyBackup({ preferences }))).toMatchObject({
      missingFiles: 1,
    });

    await storage.restoreStoredFile(preferences.backgroundImageKey, Buffer.from("png"));
    await prisma.userPreferences.update({
      where: { userId: alice },
      data: { ...preferences, backgroundMimeType: "image/png" },
    });
    expect(await importUserBackup(alice, emptyBackup({ preferences }))).toMatchObject({
      missingFiles: 0,
    });
    expect(storedFiles()).toEqual(["background.png"]);
  });
});

describe("ids that get taken while the import is writing files", () => {
  const bobsVehicle = () => prisma.vehicle.create({ data: { id: "bobs", ownerUserId: bob } });
  const cases: Array<[string, () => Promise<unknown>]> = [
    [
      "vehicle",
      () => prisma.vehicle.create({ data: { id: "v1", ownerUserId: bob, make: "Bob" } }),
    ],
    [
      "schedule",
      async () => {
        await bobsVehicle();
        await prisma.vehicleMaintenanceSchedule.create({ data: { id: "s1", vehicleId: "bobs" } });
      },
    ],
    [
      "maintenance record",
      async () => {
        await bobsVehicle();
        await prisma.maintenanceRecord.create({
          data: { id: "r1", vehicleId: "bobs", performedAt: DAY, createdByUserId: bob },
        });
      },
    ],
    [
      "expense",
      async () => {
        await bobsVehicle();
        await prisma.expense.create({ data: { id: "e1", ...expenseData(bob, "bobs", "x") } });
      },
    ],
    [
      "expense a co-user adds to the same vehicle",
      () => prisma.expense.create({ data: { id: "e1", ...expenseData(bob, "v1", "x") } }),
    ],
    [
      "custom field",
      () => prisma.vehicleCustomField.create({ data: { id: "f1", userId: bob, label: "Bob" } }),
    ],
  ];

  it.each(cases)("does not take over the other user's %s", async (name, create) => {
    if (name !== "vehicle") {
      await prisma.vehicle.create({ data: { id: "v1", ownerUserId: alice, make: "Before" } });
    }
    let expected: unknown;
    duringWrite.run = async () => {
      await create();
      expected = await everything();
    };
    const everything = async () => ({
      vehicles: await prisma.vehicle.findMany(),
      schedules: await prisma.vehicleMaintenanceSchedule.findMany(),
      records: await prisma.maintenanceRecord.findMany(),
      expenses: await prisma.expense.findMany(),
      fields: await prisma.vehicleCustomField.findMany(),
    });

    const backup = emptyBackup({
      vehicles: [{ id: "v1", make: "Alice", maintenanceSchedules: [{ id: "s1" }] }],
      maintenanceRecords: [{ id: "r1", vehicleId: "v1" }],
      expenses: [{ id: "e1", vehicleId: "v1" }],
      customFields: [{ id: "f1", label: "Alice" }],
      documents: [{ id: "d1", vehicleId: "v1", mimeType: "image/png", fileBase64: HTML }],
    });
    await expect(importUserBackup(alice, backup)).rejects.toThrow("BACKUP_CONFLICT");
    expect(await everything()).toEqual(expected);
    expect(storedFiles()).toEqual([]);

    // A second attempt sees the taken id and imports a copy next to it.
    await expect(importUserBackup(alice, backup)).resolves.toMatchObject({ skipped: 0 });
  });
});

describe("shared vehicles", () => {
  it("keeps shares and what the other user added", async () => {
    const vehicle = await prisma.vehicle.create({
      data: { ownerUserId: alice, shares: { create: { userId: bob, role: "EDITOR" } } },
    });
    const schedule = await prisma.vehicleMaintenanceSchedule.create({
      data: { vehicleId: vehicle.id, customName: "Oil" },
    });
    const record = await prisma.maintenanceRecord.create({
      data: {
        vehicleId: vehicle.id,
        scheduleId: schedule.id,
        performedAt: DAY,
        createdByUserId: bob,
      },
    });
    const document = await addDocument(bob, vehicle.id, "from-bob");
    const note = await prisma.note.create({
      data: { ownerUserId: bob, title: "n", content: "c", vehicleId: vehicle.id },
    });
    await prisma.vehicleCustomField.create({
      data: {
        userId: bob,
        label: "Bob's",
        values: { create: { vehicleId: vehicle.id, value: "1" } },
      },
    });

    const backup = await exportFor(alice);
    const summary = await importUserBackup(alice, backup);

    expect(summary.skipped).toBe(0);
    expect(await prisma.vehicleShare.findMany()).toMatchObject([{ userId: bob, role: "EDITOR" }]);
    expect(await prisma.maintenanceRecord.findMany()).toMatchObject([
      { id: record.id, scheduleId: schedule.id, createdByUserId: bob },
    ]);
    expect(await prisma.document.findMany()).toMatchObject([
      { id: document.id, uploadedByUserId: bob, storageKey: document.storageKey },
    ]);
    expect(storedFiles()).toEqual(["from-bob.pdf"]);
    expect((await prisma.note.findFirstOrThrow({ where: { id: note.id } })).vehicleId).toBe(
      vehicle.id,
    );
    expect(await prisma.vehicleCustomFieldValue.count()).toBe(1);

    // On a fresh installation the co-user's entries come back from the file.
    await prisma.vehicle.deleteMany();
    await prisma.document.deleteMany();
    await importUserBackup(alice, backup);
    expect(await prisma.maintenanceRecord.count({ where: { createdByUserId: alice } })).toBe(1);
    expect(await prisma.document.count({ where: { uploadedByUserId: alice } })).toBe(1);
  });

  it("leaves the user's own entries on someone else's vehicle in place", async () => {
    const vehicle = await prisma.vehicle.create({
      data: { ownerUserId: bob, shares: { create: { userId: alice, role: "EDITOR" } } },
    });
    const expense = await prisma.expense.create({ data: expenseData(alice, vehicle.id, "fuel") });
    const document = await addDocument(alice, vehicle.id, "receipt");
    await prisma.note.create({
      data: { ownerUserId: alice, title: "n", content: "c", vehicleId: vehicle.id },
    });
    await prisma.vehicleCustomField.create({
      data: {
        userId: alice,
        label: "Mine",
        values: { create: { vehicleId: vehicle.id, value: "1" } },
      },
    });

    const summary = await importUserBackup(alice, await exportFor(alice));

    expect(summary).toMatchObject({ expenses: 0, documents: 0, notes: 1, skipped: 3 });
    expect((await prisma.expense.findMany()).map((row) => row.id)).toEqual([expense.id]);
    expect((await prisma.document.findMany()).map((row) => row.id)).toEqual([document.id]);
    expect(storedFiles()).toEqual(["receipt.pdf"]);
    expect((await prisma.note.findFirstOrThrow()).vehicleId).toBe(vehicle.id);
    expect(await prisma.vehicleCustomFieldValue.count()).toBe(1);
  });

  it("never creates shares from a file", async () => {
    await importUserBackup(
      alice,
      emptyBackup({
        vehicles: [{ id: "v1", shares: [{ userId: bob }], ownerUserId: bob }],
        vehicleShares: [{ vehicleId: "v1", userId: bob }],
      }),
    );
    expect(await prisma.vehicleShare.count()).toBe(0);
    expect((await prisma.vehicle.findFirstOrThrow()).ownerUserId).toBe(alice);
  });
});

describe("untrusted backups", () => {
  it("skips rows that point at another user's vehicle", async () => {
    const target = await prisma.vehicle.create({ data: { ownerUserId: bob } });
    const vehicleId = target.id;
    const summary = await importUserBackup(
      alice,
      emptyBackup({
        maintenanceRecords: [{ id: "a", vehicleId }],
        expenses: [{ id: "a", vehicleId }],
        fuelEntries: [{ id: "a", vehicleId }],
        odometerLogs: [{ id: "a", vehicleId }],
        documents: [
          { id: "a", vehicleId, storageKey: "vehicles/x/a.pdf", mimeType: "application/pdf" },
        ],
        customFields: [{ id: "f", label: "f", values: [{ id: "a", vehicleId, value: "x" }] }],
        notes: [{ id: "a", title: "n", vehicleId }],
      }),
    );
    expect(summary.skipped).toBe(6);
    const row = await prisma.vehicle.findUniqueOrThrow({
      where: { id: vehicleId },
      include: {
        _count: {
          select: {
            maintenanceRecords: true,
            expenses: true,
            fuelEntries: true,
            odometerLogs: true,
            documents: true,
            customFieldValues: true,
            linkedNotes: true,
          },
        },
      },
    });
    expect(Object.values(row._count)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("imports another user's backup as independent copies", async () => {
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: bob, make: "Ford" } });
    const schedule = await prisma.vehicleMaintenanceSchedule.create({
      data: { vehicleId: vehicle.id, customName: "Oil" },
    });
    await prisma.maintenanceRecord.create({
      data: {
        vehicleId: vehicle.id,
        scheduleId: schedule.id,
        performedAt: DAY,
        createdByUserId: bob,
        items: { create: { name: "5W30" } },
      },
    });
    await prisma.expense.create({ data: expenseData(bob, vehicle.id, "oil") });
    await addDocument(bob, vehicle.id, "invoice");
    await prisma.note.create({
      data: {
        ownerUserId: bob,
        title: "n",
        content: "c",
        tags: { create: { ownerUserId: bob, name: "tag" } },
      },
    });
    const before = await exportFor(bob);
    const backup = structuredClone(before);
    backup.vehicles[0].make = "Hijacked";

    await importUserBackup(alice, backup);

    const after = await exportFor(bob);
    expect({ ...after, exportedAt: null }).toEqual({ ...before, exportedAt: null });
    expect(await exportFor(alice)).toMatchObject({
      vehicles: [{ make: "Hijacked", maintenanceSchedules: [{ customName: "Oil" }] }],
      maintenanceRecords: [{ items: [{ name: "5W30" }] }],
      documents: [{ originalFilename: "invoice.pdf" }],
      notes: [{ title: "n" }],
    });
  });

  it("rejects file types the normal upload would refuse", async () => {
    const summary = await importUserBackup(
      alice,
      emptyBackup({
        preferences: { backgroundMimeType: "text/html", backgroundFileBase64: HTML },
        vehicles: [{ id: "v1" }],
        documents: [
          { vehicleId: "v1", purpose: "VEHICLE_IMAGE", mimeType: "text/html", fileBase64: HTML },
          { vehicleId: "v1", purpose: "VEHICLE_IMAGE", mimeType: "image/svg+xml", fileBase64: HTML },
          { vehicleId: "v1", purpose: "VEHICLE_IMAGE", mimeType: "application/pdf", fileBase64: HTML },
          { vehicleId: "v1", purpose: "OTHER", mimeType: "text/html", fileBase64: HTML },
        ].map((row, index) => ({ id: `d${index}`, storageKey: `vehicles/v1/${index}`, ...row })),
      }),
    );
    expect(summary).toMatchObject({ documents: 0, skipped: 5 });
    expect(await prisma.document.count()).toBe(0);
    expect(storedFiles()).toEqual([]);
  });

  it("never reads, overwrites or deletes files by a key from the backup", async () => {
    const bobsKey = `users/${bob}/background.png`;
    await storage.restoreStoredFile(bobsKey, Buffer.from("secret"));
    const backup = emptyBackup({
      preferences: { backgroundImageKey: bobsKey, backgroundMimeType: "image/png" },
      vehicles: [{ id: "v1" }],
      documents: [
        {
          id: "d1",
          vehicleId: "v1",
          storageKey: bobsKey,
          mimeType: "image/png",
          fileBase64: Buffer.from("evil").toString("base64"),
        },
      ],
    });
    await importUserBackup(alice, backup);
    const prefs = await prisma.userPreferences.findUniqueOrThrow({ where: { userId: alice } });
    expect(prefs.backgroundImageKey).toBeNull();
    expect((await prisma.document.findFirstOrThrow()).storageKey).not.toBe(bobsKey);

    // Rows an older version already imported must be harmless as well.
    await prisma.document.updateMany({ data: { storageKey: bobsKey } });
    await prisma.userPreferences.update({
      where: { userId: alice },
      data: { backgroundImageKey: bobsKey, backgroundMimeType: "image/png" },
    });
    const secret = Buffer.from("secret").toString("base64");
    expect(JSON.stringify(await exportFor(alice))).not.toContain(secret);
    await importUserBackup(alice, emptyBackup({ preferences: {} }));
    expect((await storage.readStoredFile(bobsKey)).toString()).toBe("secret");
  });

  it("does not use a vehicle id as a path", async () => {
    await importUserBackup(
      alice,
      emptyBackup({
        vehicles: [{ id: `../users/${bob}` }],
        documents: [
          { id: "d", vehicleId: `../users/${bob}`, mimeType: "image/png", fileBase64: HTML },
        ],
      }),
    );
    expect(existsSync(path.join(workDir, "uploads", "users", bob))).toBe(false);
    expect(storedFiles()).toHaveLength(1);
  });
});

describe("image routes", () => {
  it("serve only known image types, whatever the database says", async () => {
    const { GET: getImage } = await import("@/app/api/vehicles/images/[documentId]/route");
    const { GET: getBackground } = await import("@/app/api/users/background/route");
    const vehicle = await prisma.vehicle.create({ data: { ownerUserId: alice } });
    const document = await addDocument(alice, vehicle.id, "x");
    const storageKey = `users/${alice}/background.png`;
    await storage.restoreStoredFile(storageKey, Buffer.from("x"));
    const image = async (mimeType: string) => {
      await prisma.document.update({
        where: { id: document.id },
        data: { purpose: "VEHICLE_IMAGE", mimeType },
      });
      return getImage(new Request("http://localhost/"), {
        params: Promise.resolve({ documentId: document.id }),
      });
    };
    const background = async (backgroundMimeType: string) => {
      const data = { backgroundImageKey: storageKey, backgroundMimeType };
      await prisma.userPreferences.upsert({
        where: { userId: alice },
        create: { userId: alice, ...data },
        update: data,
      });
      return getBackground();
    };

    for (const load of [image, background]) {
      expect((await load("text/html")).status).toBe(404);
      expect((await load("image/svg+xml")).status).toBe(404);
      const ok = await load("image/png");
      expect(ok.status).toBe(200);
      expect(ok.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
  });
});
