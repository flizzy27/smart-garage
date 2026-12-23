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

describe("immediate delivery", () => {
  /** Hourly worker runs, times in Europe/Berlin. */
  async function runTicks(from: string, days: number) {
    const start = Date.parse(`${from}T00:00:00Z`);
    const times: string[] = [];
    for (let tick = 0; tick < days * 24; tick++) {
      vi.setSystemTime(start + tick * 3_600_000);
      const before = sent.length;
      await runWorker();
      const time = new Date().toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).slice(5, 16);
      for (let i = before; i < sent.length; i++) times.push(time);
    }
    return times;
  }
  const settings = (data: object) => prisma.userNotificationSettings.updateMany({ data });

  it.each(["2026-03-27", "2026-10-23"])("sends one message a day from 09:00, clock change after %s", async (from) => {
    await settings({ minIntervalHours: 6 });
    await addInspection("2026-01-01");
    // Reaches its last week in the middle, which used to start a second clock.
    await addPolicy(new Date(Date.parse(from) + 9 * 86_400_000).toISOString().slice(0, 10), true);
    const times = await runTicks(from, 4);
    expect(times.map((time) => time.slice(6))).toEqual(["09:00", "09:00", "09:00", "09:00"]);
    expect(sent[3].text.split("\n")).toHaveLength(2);
  });

  it("waits for the end of quiet hours that cover 09:00", async () => {
    await settings({ quietHoursEnabled: true, quietHoursStart: "06:00", quietHoursEnd: "22:00" });
    await addInspection("2026-01-01");
    expect(await runTicks("2026-03-02", 2)).toEqual(["03-02 22:00", "03-03 22:00"]);
  });

  it.each(["00:00", "23:59", "07:00"])("ignores 09:00 when quiet hours last until %s", async (quietHoursEnd) => {
    await settings({ quietHoursEnabled: true, quietHoursStart: "09:00", quietHoursEnd });
    await addInspection("2026-01-01");
    const days = (await runTicks("2026-03-02", 3)).map((time) => time.slice(0, 5));
    expect(new Set(days).size).toBe(days.length);
    expect(days.length).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ["09:00", "23:45", "23:45"], // 15 minutes left: one run of the worker
    ["09:15", "07:00", "09:00"],
    ["09:00", "23:46", "00:00"],
    ["09:10", "23:50", "00:00"], // twice 10 minutes: a run could miss both
  ])("quiet hours %s to %s: sends at %s", async (quietHoursStart, quietHoursEnd, expected) => {
    await settings({ quietHoursEnabled: true, quietHoursStart, quietHoursEnd });
    await addInspection("2026-01-01");
    const at = async (time: string) => {
      vi.setSystemTime(new Date(`2026-03-02T${time}:00+01:00`));
      await runWorker();
      return sent.length;
    };
    expect(await at("00:00")).toBe(expected === "00:00" ? 1 : 0);
    if (expected !== "00:00") expect(await at(expected)).toBe(1);
  });

  it("puts a date entered after today's message into tomorrow's", async () => {
    await addInspection("2026-01-01");
    vi.setSystemTime(new Date("2026-03-02T10:00:00Z"));
    await runWorker();
    await addInspection("2026-01-01", "AU");
    vi.setSystemTime(new Date("2026-03-02T11:00:00Z"));
    await runWorker();
    expect(sent).toHaveLength(1);
    vi.setSystemTime(new Date("2026-03-03T10:00:00Z"));
    await runWorker();
    expect(sent[1].text.split("\n")).toHaveLength(2);
  });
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
