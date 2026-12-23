import { beforeEach, describe, expect, it, vi } from "vitest";
import de from "@/messages/de.json";
import en from "@/messages/en.json";
import { ACTION_ERROR_CODES } from "@/lib/forms/action-error";

const mocks = vi.hoisted(() => ({
  createFuelEntry: vi.fn(),
  createExpense: vi.fn(),
  logOdometerReading: vi.fn(),
  createNoteForCurrentUser: vi.fn(),
  createMaintenanceSchedule: vi.fn(),
  saveNotificationSettings: vi.fn(),
  testAllNotificationsForCurrentUser: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "de" }));
vi.mock("@/lib/services/fuel", () => mocks);
vi.mock("@/lib/services/expenses", () => mocks);
vi.mock("@/lib/services/odometer", () => mocks);
vi.mock("@/lib/services/vehicles", () => mocks);
vi.mock("@/lib/services/notes", () => mocks);
vi.mock("@/lib/services/maintenance", () => mocks);
vi.mock("@/lib/services/notifications", () => mocks);

import { createExpenseAction } from "./expenses";
import { createFuelEntryAction } from "./fuel";
import { createScheduleAction } from "./maintenance";
import { createNoteAction } from "./notes";
import { saveNotificationSettingsAction, testAllNotificationsAction } from "./notifications";
import { logOdometerReadingAction } from "./odometer";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const fuel = { vehicleId: "v", filledAt: "2026-12-23", amountEuros: "80" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("actions answer with translatable codes", () => {
  it("names the field that failed validation", async () => {
    expect(await createFuelEntryAction(null, form({ ...fuel, liters: "600" }))).toEqual({
      ok: false,
      error: "volumeInvalid",
    });
    expect(
      await createNoteAction(null, form({ title: "x".repeat(161), content: "" })),
    ).toEqual({ ok: false, error: "titleInvalid" });
    expect(
      await createScheduleAction(null, form({ vehicleId: "v", intervalMonths: "500" })),
    ).toEqual({ ok: false, error: "intervalInvalid" });
  });

  it("maps service errors", async () => {
    mocks.createExpense.mockRejectedValue(new Error("VEHICLE_NOT_FOUND"));
    expect(
      await createExpenseAction(
        null,
        form({ vehicleId: "v", category: "TAX", occurredAt: "2026-12-23" }),
      ),
    ).toEqual({ ok: false, error: "vehicleNotFound" });

    mocks.logOdometerReading.mockRejectedValue(new Error("UNAUTHORIZED"));
    expect(
      await logOdometerReadingAction(null, form({ vehicleId: "v", odometerKm: "10" })),
    ).toEqual({ ok: false, error: "sessionExpired" });
  });

  it("never passes an internal message on", async () => {
    mocks.createFuelEntry.mockRejectedValue(new Error("SQLITE_BUSY: C:/data/garage.db"));
    expect(await createFuelEntryAction(null, form(fuel))).toEqual({
      ok: false,
      error: "failed",
    });
  });

  it("covers the notification settings and the test message", async () => {
    mocks.testAllNotificationsForCurrentUser.mockResolvedValue({
      ok: false,
      error: "No notification channel enabled",
    });
    expect(await testAllNotificationsAction(null)).toEqual({ ok: false, error: "noChannel" });

    mocks.testAllNotificationsForCurrentUser.mockResolvedValue({
      ok: false,
      error: "pushover: user key invalid",
    });
    expect(await testAllNotificationsAction(null)).toEqual({
      ok: false,
      error: "sendFailed",
      partialErrors: ["pushover: user key invalid"],
    });

    mocks.saveNotificationSettings.mockRejectedValue(
      new Error("Select at least one delivery option"),
    );
    expect(await saveNotificationSettingsAction(null, form({}))).toEqual({
      ok: false,
      error: "noDelivery",
    });
  });
});

describe("messages", () => {
  it("translates every code in both languages", () => {
    for (const messages of [en, de]) {
      expect(Object.keys(messages.actionErrors).sort()).toEqual([...ACTION_ERROR_CODES].sort());
    }
  });
});
