import { getCurrentUserId } from "@/lib/auth/current-user";
import {
  CHANNEL_NAMES,
  dispatchToEnabledChannels,
  getEnabledChannels,
  type NotificationPayload,
} from "@/lib/notifications/dispatch";
import {
  canDeliverDeadlinesNow,
  canDeliverNow,
  deadlineIntervalElapsed,
  minIntervalElapsed,
} from "@/lib/notifications/schedule";
import { sendPushoverNotification, validatePushoverUser } from "@/lib/notifications/pushover";
import { sendTelegramNotification } from "@/lib/notifications/telegram";
import {
  findNotificationSettings,
  listUsersForNotificationScheduling,
  recordDispatchResult,
  touchMaintenanceAlertSent,
  touchOdometerReminderSent,
  upsertNotificationSettings,
  type NotificationSettingsRecord,
} from "@/lib/repositories/notifications";
import { getUpcomingSchedulesForOwner } from "@/lib/repositories/maintenance";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import {
  findLastReminderSentAt,
  listDeadlineRows,
  markRemindersSent,
} from "@/lib/repositories/reminder-deliveries";
import {
  isWithinReminderPeriod,
  reminderIntervalHours,
  toDeadlines,
  type Deadline,
} from "@/lib/reminders/deadlines";
import { formatCalendarDate, todayIsoDate } from "@/lib/regional/date";
import { vehicleEditWhere } from "@/lib/vehicles/access";
import { formatDistance } from "@/lib/regional/distance";
import { listEditableVehiclesForOdometerReminder } from "@/lib/repositories/vehicles";
import type { NotificationSettingsInput } from "@/lib/validations/notifications";

export async function getNotificationSettingsForCurrentUser(): Promise<NotificationSettingsRecord | null> {
  const userId = await getCurrentUserId();
  return findNotificationSettings(userId);
}

export async function saveNotificationSettings(input: NotificationSettingsInput) {
  const userId = await getCurrentUserId();

  if (input.pushoverEnabled) {
    if (!input.pushoverUserKey?.trim() || !input.pushoverAppToken?.trim()) {
      throw new Error("Pushover user key and app token are required");
    }
    const validation = await validatePushoverUser(
      input.pushoverUserKey.trim(),
      input.pushoverAppToken.trim(),
    );
    if (!validation.ok) {
      throw new Error(validation.error);
    }
  }

  if (input.telegramEnabled) {
    if (!input.telegramBotToken?.trim() || !input.telegramChatId?.trim()) {
      throw new Error("Telegram bot token and chat ID are required");
    }
  }

  if (!input.deliveryImmediate && !input.deliveryScheduled) {
    throw new Error("Select at least one delivery option");
  }

  if (
    !input.eventMaintenanceOverdue &&
    !input.eventMaintenanceDueSoon &&
    !input.eventMaintenanceLogged &&
    !input.eventExpenseAdded &&
    !input.eventOdometerReminder &&
    !input.eventInspectionDue &&
    !input.eventInsuranceExpiring
  ) {
    throw new Error("Select at least one notification event");
  }

  return upsertNotificationSettings(userId, {
    pushoverEnabled: input.pushoverEnabled,
    pushoverUserKey: input.pushoverUserKey?.trim() || null,
    pushoverAppToken: input.pushoverAppToken?.trim() || null,
    telegramEnabled: input.telegramEnabled,
    telegramBotToken: input.telegramBotToken?.trim() || null,
    telegramChatId: input.telegramChatId?.trim() || null,
    eventMaintenanceOverdue: input.eventMaintenanceOverdue,
    eventMaintenanceDueSoon: input.eventMaintenanceDueSoon,
    eventMaintenanceLogged: input.eventMaintenanceLogged,
    eventExpenseAdded: input.eventExpenseAdded,
    eventOdometerReminder: input.eventOdometerReminder,
    eventInspectionDue: input.eventInspectionDue,
    eventInsuranceExpiring: input.eventInsuranceExpiring,
    odometerReminderDays: input.odometerReminderDays,
    deliveryImmediate: input.deliveryImmediate,
    deliveryScheduled: input.deliveryScheduled,
    scheduledTime: input.scheduledTime ?? "08:00",
    scheduledDays: input.scheduledDays ?? "MO,TU,WE,TH,FR,SA,SU",
    minIntervalHours: input.minIntervalHours,
    quietHoursEnabled: input.quietHoursEnabled,
    quietHoursStart: input.quietHoursStart ?? "22:00",
    quietHoursEnd: input.quietHoursEnd ?? "07:00",
    timezone: input.timezone,
  });
}

async function deliver(
  userId: string,
  settings: NotificationSettingsRecord,
  payload: NotificationPayload,
) {
  const result = await dispatchToEnabledChannels(settings, payload);
  await recordDispatchResult(userId, result).catch((error) => {
    // The message is out. Failing here would send it again on the next run.
    console.error("[notifications] could not store the channel state:", error);
  });
  return result;
}

export async function testAllNotificationChannels(
  userId: string,
  settings: NotificationSettingsRecord,
  locale: "en" | "de",
) {
  const channels = getEnabledChannels(settings);
  if (channels.length === 0) {
    return { ok: false as const, error: "No notification channel enabled" };
  }

  const title = locale === "de" ? "Smart Garage Test" : "Smart Garage test";
  const message =
    locale === "de"
      ? "Testbenachrichtigung — alle aktivierten Kanäle sollten diese Nachricht erhalten."
      : "Test notification — all enabled channels should receive this message.";
  const result = await deliver(userId, settings, {
    title,
    message,
  });

  const errors = result.failures.map(
    ({ channel, error }) => `${CHANNEL_NAMES[channel]}: ${error}`,
  );

  if (result.sentChannels.length === 0) {
    return { ok: false as const, error: errors.join("; ") };
  }

  return {
    ok: true as const,
    sentChannels: result.sentChannels,
    errors,
  };
}

export async function testAllNotificationsForCurrentUser(locale: "en" | "de") {
  const userId = await getCurrentUserId();
  const settings = await findNotificationSettings(userId);

  if (!settings) {
    return { ok: false as const, error: "Save notification settings first" };
  }

  return testAllNotificationChannels(userId, settings, locale);
}

/**
 * Background-worker entry point: iterates every user with notification
 * settings + at least one enabled channel and sends whatever their delivery
 * rules allow now. Called on a schedule by the instrumentation worker — NOT on
 * page requests.
 */
export async function runMaintenanceAlertsForAllUsers() {
  const users = await listUsersForNotificationScheduling();
  for (const { userId, locale, settings } of users) {
    for (const send of [sendMaintenanceDueAlerts, sendDeadlineReminders, sendOdometerReminder]) {
      try {
        if (canDeliverNow(settings)) await send(userId, locale, settings);
      } catch (error) {
        // Keep the worker resilient — one failure must not stop the others.
        console.error(`[notifications] alerts for user ${userId} failed:`, error);
      }
    }
  }
}

async function sendMaintenanceDueAlerts(
  userId: string,
  locale: "en" | "de",
  settings: NotificationSettingsRecord,
) {
  if (!minIntervalElapsed(settings, settings.lastMaintenanceAlertAt, settings.minIntervalHours)) {
    return;
  }

  const upcoming = await getUpcomingSchedulesForOwner(
    userId,
    locale,
    30,
    vehicleEditWhere(userId),
  );
  const matched = upcoming.filter((item) => {
    if (item.dueStatus === "OVERDUE") return settings.eventMaintenanceOverdue;
    if (item.dueStatus === "DUE_SOON") return settings.eventMaintenanceDueSoon;
    return false;
  });

  if (matched.length === 0) return;
  const { distanceUnit } = await findPreferencesForUser(userId);

  const title =
    locale === "de"
      ? `${matched.length} Wartung${matched.length === 1 ? "" : "en"}`
      : `${matched.length} maintenance item${matched.length === 1 ? "" : "s"}`;

  const lines = matched.slice(0, 8).map((item) => {
    const status =
      item.dueStatus === "OVERDUE"
        ? locale === "de"
          ? "überfällig"
          : "overdue"
        : locale === "de"
          ? "bald fällig"
          : "due soon";

    const detailParts: string[] = [];
    if (item.dueInDays != null) {
      const days = item.dueInDays;
      const daysLabel =
        locale === "de"
          ? days < 0
            ? `${Math.abs(days)} Tage drüber`
            : days === 0
              ? "heute"
              : `noch ${days} Tage`
          : days < 0
            ? `${Math.abs(days)} days past`
            : days === 0
              ? "today"
              : `${days} days left`;
      detailParts.push(daysLabel);
    }
    if (item.dueInKm != null) {
      const isPast = item.dueInKm < 0;
      const distance = formatDistance(Math.abs(item.dueInKm), locale, distanceUnit);
      detailParts.push(
        locale === "de"
          ? isPast
            ? `${distance} drüber`
            : `noch ${distance}`
          : isPast
            ? `${distance} past`
            : `${distance} left`,
      );
    }

    const detail = detailParts.length > 0 ? ` (${detailParts.join(", ")})` : "";
    return `• ${item.vehicleName}: ${item.name} — ${status}${detail}`;
  });

  if (matched.length > lines.length) {
    const more = matched.length - lines.length;
    lines.push(locale === "de" ? `+ ${more} weitere` : `+ ${more} more`);
  }
  const message = lines.join("\n");

  const result = await deliver(userId, settings, {
    title,
    message,
    priority: matched.some((item) => item.dueStatus === "OVERDUE") ? 1 : 0,
  });

  if (result.sentChannels.length === 0) return;

  await touchMaintenanceAlertSent(userId);
}

const MAX_DEADLINE_LINES = 10;

function shouldRemind(deadline: Deadline, settings: NotificationSettingsRecord): boolean {
  const isWanted =
    deadline.kind === "INSURANCE" ? settings.eventInsuranceExpiring : settings.eventInspectionDue;
  if (!isWanted || !isWithinReminderPeriod(deadline)) return false;

  // An ended policy needs one last message, not a daily one.
  if (deadline.kind === "INSURANCE" && deadline.daysLeft < 0 && deadline.lastSentAt) {
    return todayIsoDate(settings.timezone, deadline.lastSentAt) <=
      deadline.dueAt.toISOString().slice(0, 10);
  }

  return deadlineIntervalElapsed(
    settings,
    deadline.lastSentAt,
    reminderIntervalHours(deadline, settings.minIntervalHours),
  );
}

function deadlineLine(deadline: Deadline, locale: "en" | "de"): string {
  const { vehicle, daysLeft } = deadline;
  const isGerman = locale === "de";
  const name =
    [vehicle.make, vehicle.model].filter(Boolean).join(" ") ||
    vehicle.licensePlate ||
    (isGerman ? "Fahrzeug" : "Vehicle");
  const date = formatCalendarDate(deadline.dueAt, locale, {
    day: "2-digit",
    month: isGerman ? "2-digit" : "short",
    year: "numeric",
  });
  const days = Math.abs(daysLeft);
  const when = isGerman
    ? daysLeft === 0
      ? "heute"
      : `${daysLeft < 0 ? "seit" : "noch"} ${days} ${days === 1 ? "Tag" : daysLeft < 0 ? "Tagen" : "Tage"}`
    : daysLeft === 0
      ? "today"
      : `${days} ${days === 1 ? "day" : "days"} ${daysLeft < 0 ? "ago" : "left"}`;

  if (deadline.kind !== "INSURANCE") {
    const text = isGerman
      ? `${deadline.kind} ${daysLeft < 0 ? "überfällig" : "fällig"}: ${date}`
      : `${deadline.kind} inspection ${daysLeft < 0 ? "overdue" : "due"}: ${date}`;
    return `• ${name}: ${text} (${when})`;
  }

  if (deadline.autoRenew) {
    return isGerman
      ? `• ${name}: Versicherung ${deadline.provider} verlängert sich am ${date} (${when}). Kündigungsfrist im Vertrag prüfen.`
      : `• ${name}: insurance ${deadline.provider} renews on ${date} (${when}). Check the notice period in your contract.`;
  }
  return isGerman
    ? `• ${name}: Versicherung ${deadline.provider} ${daysLeft < 0 ? "ist abgelaufen" : "endet"}: ${date} (${when})`
    : `• ${name}: insurance ${deadline.provider} ${daysLeft < 0 ? "has ended" : "ends"}: ${date} (${when})`;
}

/** Inspections and insurance, all in one message, with immediate delivery at most once a day. */
async function sendDeadlineReminders(
  userId: string,
  locale: "en" | "de",
  settings: NotificationSettingsRecord,
) {
  if (!settings.eventInspectionDue && !settings.eventInsuranceExpiring) return;
  if (!canDeliverDeadlinesNow(settings)) return;
  if (
    !settings.deliveryScheduled &&
    !deadlineIntervalElapsed(settings, await findLastReminderSentAt(userId), 24)
  ) {
    return;
  }

  const { inspections, policies } = await listDeadlineRows(
    userId,
    vehicleEditWhere(userId),
  );
  const due = toDeadlines(inspections, policies, todayIsoDate(settings.timezone)).filter(
    (deadline) => shouldRemind(deadline, settings),
  );
  if (due.length === 0) return;

  const lines = due
    .slice(0, MAX_DEADLINE_LINES)
    .map((deadline) => deadlineLine(deadline, locale));
  if (due.length > lines.length) {
    const more = due.length - lines.length;
    lines.push(locale === "de" ? `+ ${more} weitere` : `+ ${more} more`);
  }

  const result = await deliver(userId, settings, {
    title: locale === "de" ? "Fristen für deine Fahrzeuge" : "Deadlines for your vehicles",
    message: lines.join("\n"),
    priority: due.some((deadline) => deadline.daysLeft < 0) ? 1 : 0,
  });
  if (result.sentChannels.length === 0) return;

  await markRemindersSent(userId, due, new Date());
}

async function sendOdometerReminder(
  userId: string,
  locale: "en" | "de",
  settings: NotificationSettingsRecord,
) {
  if (
    !settings.eventOdometerReminder ||
    !minIntervalElapsed(
      settings,
      settings.lastOdometerReminderAt,
      settings.odometerReminderDays * 24,
    )
  ) {
    return;
  }

  const vehicles = await listEditableVehiclesForOdometerReminder(userId);
  if (vehicles.length === 0) return;
  const preferences = await findPreferencesForUser(userId);

  const title =
    locale === "de" ? "Kilometerstand aktualisieren" : "Update odometer";
  const intro =
    locale === "de"
      ? "Bitte trage deinen aktuellen Kilometerstand ein."
      : "Please enter your current odometer reading.";
  const fallbackVehicle = locale === "de" ? "Fahrzeug" : "Vehicle";
  const lines = vehicles.slice(0, 6).map((vehicle) => {
    const label =
      [vehicle.make, vehicle.model].filter(Boolean).join(" ") ||
      vehicle.licensePlate ||
      fallbackVehicle;
    return `- ${label}: ${formatDistance(
      vehicle.currentOdometerKm,
      locale,
      preferences.distanceUnit,
    )}`;
  });
  const more =
    vehicles.length > 6
      ? locale === "de"
        ? `\n+ ${vehicles.length - 6} weitere`
        : `\n+ ${vehicles.length - 6} more`
      : "";
  const message = `${intro}\n${lines.join("\n")}${more}`;

  const result = await deliver(userId, settings, {
    title,
    message,
  });

  if (result.sentChannels.length === 0) return;

  await touchOdometerReminderSent(userId);
}

export async function notifyMaintenanceLogged(
  userId: string,
  input: {
    title: string;
    vehicleLabel: string;
    performedAt: Date;
    costCents: number;
    currency: string;
  },
  locale: "en" | "de" = "de",
) {
  const settings = await findNotificationSettings(userId);
  if (!settings?.eventMaintenanceLogged) return;
  if (getEnabledChannels(settings).length === 0) return;
  if (!canDeliverNow(settings)) return;

  const date = input.performedAt.toLocaleDateString(locale === "de" ? "de-DE" : "en-US");
  const cost =
    input.costCents > 0
      ? `${(input.costCents / 100).toFixed(2)} ${input.currency}`
      : locale === "de"
        ? "keine Kosten"
        : "no cost";

  const title =
    locale === "de" ? "Service protokolliert" : "Service logged";
  const message =
    locale === "de"
      ? `${input.title} · ${input.vehicleLabel} · ${date} · ${cost}`
      : `${input.title} · ${input.vehicleLabel} · ${date} · ${cost}`;

  await deliver(userId, settings, {
    title,
    message,
  });
}

export async function notifyExpenseAdded(
  userId: string,
  expense: {
    description: string | null;
    amountCents: bigint | number;
    currency: string;
    vehicle: { make: string | null; model: string | null; licensePlate: string | null };
  },
  locale: "en" | "de" = "de",
) {
  const settings = await findNotificationSettings(userId);
  if (!settings?.eventExpenseAdded) return;
  if (getEnabledChannels(settings).length === 0) return;
  if (!canDeliverNow(settings)) return;

  const vehicleLabel =
    [expense.vehicle.make, expense.vehicle.model].filter(Boolean).join(" ") ||
    expense.vehicle.licensePlate ||
    (locale === "de" ? "Fahrzeug" : "Vehicle");
  const amount = (Number(expense.amountCents) / 100).toFixed(2);
  const label = expense.description || (locale === "de" ? "Ausgabe" : "Expense");

  const title = locale === "de" ? "Neue Ausgabe" : "New expense";
  const message = `${label} · ${vehicleLabel} · ${amount} ${expense.currency}`;

  await deliver(userId, settings, {
    title,
    message,
  });
}

// Keep individual channel tests for optional per-channel debugging
export async function testPushoverSettings(
  userKey: string,
  appToken: string,
  locale: "en" | "de",
) {
  const validation = await validatePushoverUser(userKey.trim(), appToken.trim());
  if (!validation.ok) return validation;

  const title = locale === "de" ? "Smart Garage Test" : "Smart Garage test";
  const message =
    locale === "de"
      ? "Pushover-Benachrichtigungen funktionieren."
      : "Pushover notifications are working.";

  return sendPushoverNotification({
    userKey: userKey.trim(),
    appToken: appToken.trim(),
    title,
    message,
  });
}

export async function testTelegramSettings(
  botToken: string,
  chatId: string,
  locale: "en" | "de",
) {
  const text =
    locale === "de"
      ? "<b>Smart Garage</b>\nTelegram-Benachrichtigungen funktionieren."
      : "<b>Smart Garage</b>\nTelegram notifications are working.";

  return sendTelegramNotification({
    botToken: botToken.trim(),
    chatId: chatId.trim(),
    text,
  });
}
