import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "unused" }));

// Weeks of worker runs against a real database take seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-deadlines-"));
const databaseUrl = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;
const day = (value: string) => new Date(`${value}T00:00:00Z`);

let prisma: typeof import("@/lib/prisma").prisma;
let runWorker: () => Promise<void>;
let sent: { user: string; title: string; text: string; day: string }[];
let pushover: () => Response;
let ownerId: string;
let vehicleId: string;

beforeAll(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });
  vi.stubEnv("DATABASE_URL", databaseUrl);
  ({ prisma } = await import("@/lib/prisma"));
  ({ runMaintenanceAlertsForAllUsers: runWorker } = await import("./notifications"));
});

afterAll(async () => {
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} // Windows may still hold the database file
});

function createUser(username: string, settings: Record<string, unknown> = {}) {
  return prisma.user.create({
    data: {
      username, email: `${username}@example.test`, passwordHash: "x",
      preferences: { create: { locale: "en" } },
      notificationSettings: {
        create: {
          pushoverEnabled: true, pushoverUserKey: username, pushoverAppToken: "t",
          minIntervalHours: 24, ...settings,
        },
      },
    },
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  sent = [];
  pushover = () => Response.json({ status: 1 });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const response = pushover();
    const body = init.body as URLSearchParams;
    if (response.ok) {
      sent.push({
        user: body.get("user")!, title: body.get("title")!, text: body.get("message")!,
        day: new Date().toISOString().slice(0, 10),
      });
    }
    return response;
  });
  await prisma.user.deleteMany();
  ownerId = (await createUser("owner")).id;
  vehicleId = (await prisma.vehicle.create({ data: { ownerUserId: ownerId, make: "VW", model: "Golf" } })).id;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const addInspection = (nextDueAt: string, type: "HU" | "AU" = "HU") =>
  prisma.vehicleInspection.create({ data: { vehicleId, type, nextDueAt: day(nextDueAt) } });
const addPolicy = (endDate: string, autoRenew: boolean, startDate = "2020-01-01") =>
  prisma.insurancePolicy.create({
    data: {
      vehicleId, provider: "HUK", premiumCents: BigInt(1), autoRenew,
      startDate: day(startDate), endDate: day(endDate),
    },
  });

/** Runs the worker twice a day; the full 15 minute grid is covered elsewhere. */
async function runDays(from: string, days: number) {
  const start = Date.parse(`${from}T09:00:00Z`);
  for (let half = 0; half < days * 2; half++) {
    vi.setSystemTime(start + half * 12 * 60 * 60 * 1000);
    await runWorker();
  }
}

describe("inspections", () => {
  it("remind weekly, daily in the last week, and daily once overdue", async () => {
    await addInspection("2026-03-29");
    await runDays("2026-02-20", 41);
    expect(sent.map((message) => message.day)).toEqual([
      "2026-03-01", "2026-03-08", "2026-03-15",
      ...[22, 23, 24, 25, 26, 27, 28, 29, 30, 31].map((date) => `2026-03-${date}`),
      "2026-04-01",
    ]);
    expect(sent[0].text).toBe("• VW Golf: HU inspection due: Mar 29, 2026 (28 days left)");
    expect(sent[10].text).toContain("(today)");
    expect(sent[11].text).toBe("• VW Golf: HU inspection overdue: Mar 29, 2026 (1 day ago)");
  });

  it("follow the chosen interval once overdue", async () => {
    await prisma.userNotificationSettings.updateMany({ data: { minIntervalHours: 168 } });
    await addInspection("2026-01-01");
    await runDays("2026-03-01", 15);
    expect(sent.map((message) => message.day)).toEqual(["2026-03-01", "2026-03-08", "2026-03-15"]);
  });

  it("start over when the date has moved", async () => {
    const { id } = await addInspection("2026-03-20");
    await runDays("2026-03-01", 1);
    await prisma.vehicleInspection.update({ where: { id }, data: { nextDueAt: day("2026-03-25") } });
    await runDays("2026-03-02", 1);
    expect(sent).toHaveLength(2);
    expect(await prisma.reminderDelivery.count()).toBe(1);
  });
});

describe("insurance", () => {
  it("that renews itself is reminded before the renewal and then stays quiet", async () => {
    await addPolicy("2020-04-01", true);
    await runDays("2026-03-30", 10);
    expect(sent.map((message) => message.day)).toEqual(["2026-03-30", "2026-03-31", "2026-04-01"]);
    expect(sent[0].text).toBe(
      "• VW Golf: insurance HUK renews on Apr 01, 2026 (2 days left). Check the notice period in your contract.",
    );
  });

  it("that ends gets exactly one message afterwards", async () => {
    await addPolicy("2026-04-01", false);
    await runDays("2026-03-31", 10);
    expect(sent.map((message) => message.day)).toEqual(["2026-03-31", "2026-04-01", "2026-04-02"]);
    expect(sent[2].text).toContain("has ended: Apr 01, 2026 (1 day ago)");
  });

  it("that ended long before the update gets one message", async () => {
    await addPolicy("2024-04-01", false);
    await runDays("2026-03-31", 10);
    expect(sent).toHaveLength(1);
  });
});

it("collects everything in one message after an update", async () => {
  await addInspection("2026-01-01", "HU");
  await addInspection("2026-01-01", "AU");
  await addPolicy("2026-04-01", true);
  await runDays("2026-03-01", 1);
  expect(sent).toHaveLength(1);
  expect(sent[0].text.split("\n")).toHaveLength(3);
});

it("reaches owner and editors, not viewers, former editors or deleted vehicles", async () => {
  const roles = { editor: "EDITOR", viewer: "VIEWER" } as const;
  for (const [name, role] of Object.entries(roles)) {
    const user = await createUser(name);
    await prisma.vehicleShare.create({ data: { vehicleId, userId: user.id, role } });
  }
  await createUser("former");
  await addInspection("2026-01-01");
  await runDays("2026-03-01", 1);
  expect(sent.map((message) => message.user).sort()).toEqual(["editor", "owner"]);

  await prisma.vehicle.update({ where: { id: vehicleId }, data: { deletedAt: new Date() } });
  await runDays("2026-03-05", 1);
  expect(sent).toHaveLength(2);
});

it("respects the two switches", async () => {
  await addInspection("2026-01-01");
  await addPolicy("2026-03-10", true);
  await prisma.userNotificationSettings.updateMany({ data: { eventInspectionDue: false } });
  await runDays("2026-03-01", 1);
  expect(sent[0].text).toMatch(/^[^\n]*insurance[^\n]*$/);
  await prisma.userNotificationSettings.updateMany({
    data: { eventInspectionDue: true, eventInsuranceExpiring: false },
  });
  await runDays("2026-03-08", 1);
  expect(sent[1].text).toMatch(/^[^\n]*HU[^\n]*$/);
});

it("stores the channel state and tries again after a failure", async () => {
  await addInspection("2026-01-01");
  pushover = () => Response.json({ status: 0, errors: ["user key is invalid"] }, { status: 400 });
  vi.setSystemTime(new Date("2026-03-01T09:00:00Z"));
  await runWorker();
  const read = () => prisma.userNotificationSettings.findUniqueOrThrow({ where: { userId: ownerId } });
  expect(await read()).toMatchObject({
    pushoverLastSentAt: null,
    pushoverLastError: "user key is invalid",
    pushoverLastErrorAt: new Date("2026-03-01T09:00:00Z"),
  });

  pushover = () => Response.json({ status: 1 });
  vi.setSystemTime(new Date("2026-03-01T09:15:00Z"));
  await runWorker();
  expect(sent).toHaveLength(1);
  expect((await read()).pushoverLastSentAt).toEqual(new Date("2026-03-01T09:15:00Z"));
});
