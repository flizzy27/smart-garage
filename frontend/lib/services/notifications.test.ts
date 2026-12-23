import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Call = { channel: "pushover" | "telegram"; text: string; at: Date };

const db = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  distanceUnit: "km",
  schedules: [] as Array<Record<string, unknown>>,
  vehicles: [] as Array<Record<string, unknown>>,
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "u1" }));
vi.mock("@/lib/repositories/notifications", () => ({
  findNotificationSettings: async () => db.settings,
  recordDispatchResult: async () => undefined,
  listUsersForNotificationScheduling: async () => [
    { userId: "u1", locale: "en", settings: { ...db.settings } },
  ],
  touchMaintenanceAlertSent: async () => {
    db.settings.lastMaintenanceAlertAt = new Date();
  },
  touchOdometerReminderSent: async () => {
    db.settings.lastOdometerReminderAt = new Date();
  },
}));
vi.mock("@/lib/repositories/reminder-deliveries", () => ({
  listDeadlineRowsForReminders: async () => ({ inspections: [], policies: [] }),
}));
vi.mock("@/lib/repositories/maintenance", () => ({
  getUpcomingSchedulesForOwner: async () => db.schedules,
}));
vi.mock("@/lib/repositories/vehicles", () => ({
  listEditableVehiclesForOdometerReminder: async () => db.vehicles,
}));
vi.mock("@/lib/repositories/preferences", () => ({
  findPreferencesForUser: async () => ({ distanceUnit: db.distanceUnit }),
}));

import { runMaintenanceAlertsForAllUsers, testAllNotificationsForCurrentUser } from "./notifications";

const SCHEDULED_ONLY = { deliveryImmediate: false, deliveryScheduled: true };
const TELEGRAM = { telegramEnabled: true, telegramBotToken: "secret-token", telegramChatId: "1" };

let calls: Call[];
let telegram: () => Response | Promise<Response>;
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  calls = [];
  db.distanceUnit = "km";
  telegram = () => Response.json({ ok: true });
  db.schedules = [{ vehicleName: "VW Golf", name: "Oil", dueStatus: "OVERDUE", dueInDays: -1, dueInKm: null }];
  db.vehicles = [{ make: "VW", model: "Golf", licensePlate: null, currentOdometerKm: 1000 }];
  db.settings = {
    pushoverEnabled: true, pushoverUserKey: "k", pushoverAppToken: "t",
    telegramEnabled: false, telegramBotToken: null, telegramChatId: null,
    eventMaintenanceOverdue: true, eventMaintenanceDueSoon: true,
    eventOdometerReminder: false, odometerReminderDays: 7,
    deliveryImmediate: true, deliveryScheduled: false,
    scheduledTime: "08:00", scheduledDays: "MO,TU,WE,TH,FR,SA,SU", minIntervalHours: 24,
    quietHoursEnabled: false, quietHoursStart: null, quietHoursEnd: null,
    timezone: "Europe/Berlin", lastMaintenanceAlertAt: null, lastOdometerReminderAt: null,
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    // Sending takes a moment, so the stored time is later than the tick.
    vi.setSystemTime(Date.now() + 400);
    const isTelegram = url.includes("telegram");
    if (isTelegram) {
      const response = await telegram();
      if (response.ok) {
        calls.push({ channel: "telegram", text: JSON.parse(String(init.body)).text, at: new Date() });
      }
      return response;
    }
    const body = init.body as URLSearchParams;
    calls.push({ channel: "pushover", text: body.get("message")!, at: new Date() });
    return Response.json({ status: 1 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Runs the worker every 15 minutes, like instrumentation.ts does. */
async function runTicks(from: string, days: number, isDown = (_at: Date) => false) {
  const start = new Date(from).getTime();
  for (let tick = 0; tick < days * 96; tick++) {
    const at = new Date(start + tick * 15 * 60 * 1000);
    if (isDown(at)) continue;
    vi.setSystemTime(at);
    await runMaintenanceAlertsForAllUsers();
  }
}

const sentTimes = () =>
  calls.map((call) =>
    call.at.toLocaleString("sv-SE", {
      timeZone: "Europe/Berlin",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }),
  );
const sentDays = () =>
  calls.map((call) => call.at.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }));

describe("scheduled window", () => {
  it.each([
    ["in winter", "2026-01-05T00:01:00Z"],
    ["across the start of daylight saving time", "2026-03-22T00:01:00Z"],
    ["across the end of daylight saving time", "2026-10-18T00:01:00Z"],
  ])("sends once on each of 14 days with a 24 hour interval, %s", async (_name, from) => {
    Object.assign(db.settings, SCHEDULED_ONLY);
    await runTicks(from, 14);
    expect(calls).toHaveLength(14);
    expect(new Set(sentDays()).size).toBe(14);
  });

  it("sends the weekly odometer reminder every Monday", async () => {
    Object.assign(db.settings, SCHEDULED_ONLY, { eventOdometerReminder: true, scheduledDays: "MO" });
    db.schedules = [];
    await runTicks("2026-03-02T00:01:00Z", 42);
    expect(sentDays()).toEqual([
      "2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30", "2026-04-06",
    ]);
  });

  it.each([
    ["08:00", ["05 08:01", "06 08:01"]],
    ["00:00", ["05 00:01", "06 00:01"]],
    ["23:55", ["05 00:01", "06 00:01", "07 00:01"]],
  ])("sends at %s, not earlier and once a day even without an interval", async (scheduledTime, times) => {
    Object.assign(db.settings, SCHEDULED_ONLY, { scheduledTime, minIntervalHours: 0 });
    // Starts at midnight in Berlin.
    await runTicks("2026-01-04T23:01:00Z", scheduledTime === "23:55" ? 2.02 : 2);
    expect(sentTimes().map((time) => time.replace(/^\D*/, ""))).toEqual(times);
  });

  it("only uses the window when immediate delivery is on as well", async () => {
    Object.assign(db.settings, { deliveryScheduled: true });
    await runTicks("2026-01-04T23:01:00Z", 1);
    expect(sentTimes()).toEqual(["05 08:01"]);
  });

  it.each([
    ["06:00", ["05 07:01", "06 07:01"]],
    ["23:00", ["05 07:01", "06 07:01"]],
  ])("sends after the quiet hours when %s lies inside them", async (scheduledTime, times) => {
    Object.assign(db.settings, SCHEDULED_ONLY, {
      scheduledTime, quietHoursEnabled: true, quietHoursStart: "22:00", quietHoursEnd: "07:00",
    });
    await runTicks("2026-01-04T23:01:00Z", 2);
    expect(sentTimes()).toEqual(times);
  });

  it("catches up when the container was down at the chosen time", async () => {
    Object.assign(db.settings, SCHEDULED_ONLY, { scheduledDays: "MO" });
    const downUntil = new Date("2026-01-05T09:30:00Z");
    await runTicks("2026-01-04T23:01:00Z", 8, (at) => at < downUntil);
    expect(sentTimes()).toEqual(["05 10:31", "12 08:01"]);
  });

  it("does not send at any other time of the day", async () => {
    Object.assign(db.settings, SCHEDULED_ONLY);
    await runTicks("2026-01-05T11:01:00Z", 0.7);
    expect(calls).toHaveLength(0);
  });

  it("keeps the full interval for immediate delivery", async () => {
    await runTicks("2026-01-05T00:00:00Z", 1);
    expect(calls).toHaveLength(1);
  });
});

describe("maintenance message", () => {
  it("uses miles and says how many entries are not listed", async () => {
    db.distanceUnit = "mi";
    db.schedules = Array.from({ length: 11 }, (_, i) => ({
      vehicleName: "VW", name: `S${i}`, dueStatus: "OVERDUE", dueInDays: null,
      dueInKm: i === 0 ? -1609 : 3219,
    }));
    await runMaintenanceAlertsForAllUsers();
    const lines = calls[0].text.split("\n");
    expect(lines).toHaveLength(9);
    expect(lines[0]).toContain("(1,000 mi past)");
    expect(lines[1]).toContain("(2,000 mi left)");
    expect(lines[8]).toBe("+ 3 more");
  });
});

describe("delivery", () => {
  it("escapes names for Telegram and leaves Pushover text alone", async () => {
    Object.assign(db.settings, TELEGRAM, { eventOdometerReminder: true });
    db.schedules[0].name = "Tyres <4 mm & rims";
    db.vehicles[0].model = "<Golf>";
    await runMaintenanceAlertsForAllUsers();
    const texts = (channel: Call["channel"]) =>
      calls.filter((call) => call.channel === channel).map((call) => call.text);
    expect(texts("telegram")[0]).toMatch(/^<b>1 maintenance item<\/b>\n/);
    expect(texts("telegram")[0]).toContain("Tyres &lt;4 mm &amp; rims");
    expect(texts("telegram")[1]).toContain("VW &lt;Golf&gt;");
    expect(texts("pushover")[0]).toContain("Tyres <4 mm & rims");
  });

  it.each([
    ["is unreachable", () => Promise.reject(new TypeError("fetch failed https://x/botsecret-token/"))],
    ["answers with an error page", () => new Response("<html>", { status: 502 })],
    ["rejects the message", () => Response.json({ ok: false, description: "chat not found" }, { status: 400 })],
  ])("does not repeat the other channel when Telegram %s, and logs why", async (_name, answer) => {
    Object.assign(db.settings, TELEGRAM);
    telegram = answer;
    await runTicks("2026-01-05T08:00:00Z", 0.125);
    expect(calls.map((call) => call.channel)).toEqual(["pushover"]);
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).toContain("Telegram");
    expect(logged).not.toContain("secret-token");
  });

  it("retries when no channel worked", async () => {
    Object.assign(db.settings, TELEGRAM, { pushoverEnabled: false });
    telegram = () => Promise.reject(new TypeError("fetch failed"));
    await runMaintenanceAlertsForAllUsers();
    telegram = () => Response.json({ ok: true });
    await runMaintenanceAlertsForAllUsers();
    expect(calls).toHaveLength(1);
  });

  it("reports a partial failure of the test message", async () => {
    Object.assign(db.settings, TELEGRAM);
    telegram = () => Promise.reject(new TypeError("fetch failed"));
    expect(await testAllNotificationsForCurrentUser("en")).toMatchObject({
      ok: true,
      sentChannels: ["pushover"],
      errors: [expect.stringContaining("Telegram")],
    });
  });

  it("logs when preparing a user's alerts fails", async () => {
    db.settings.timezone = "Nowhere";
    db.settings.quietHoursEnabled = true;
    db.settings.quietHoursStart = "22:00";
    db.settings.quietHoursEnd = "07:00";
    await runMaintenanceAlertsForAllUsers();
    expect(errorLog).toHaveBeenCalled();
  });
});
