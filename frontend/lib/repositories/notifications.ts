import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withDbRetry } from "@/lib/db/retry";
import {
  getEnabledChannels,
  type DispatchResult,
  type NotificationChannel,
} from "@/lib/notifications/dispatch";

export type NotificationSettingsRecord = {
  pushoverEnabled: boolean;
  pushoverUserKey: string | null;
  pushoverAppToken: string | null;
  telegramEnabled: boolean;
  telegramBotToken: string | null;
  telegramChatId: string | null;
  eventMaintenanceOverdue: boolean;
  eventMaintenanceDueSoon: boolean;
  eventMaintenanceLogged: boolean;
  eventExpenseAdded: boolean;
  eventOdometerReminder: boolean;
  eventInspectionDue: boolean;
  eventInsuranceExpiring: boolean;
  odometerReminderDays: number;
  deliveryImmediate: boolean;
  deliveryScheduled: boolean;
  scheduledTime: string | null;
  scheduledDays: string | null;
  minIntervalHours: number;
  quietHoursEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  timezone: string;
  lastMaintenanceAlertAt: Date | null;
  lastOdometerReminderAt: Date | null;
  pushoverLastSentAt: Date | null;
  pushoverLastError: string | null;
  pushoverLastErrorAt: Date | null;
  telegramLastSentAt: Date | null;
  telegramLastError: string | null;
  telegramLastErrorAt: Date | null;
};

/**
 * Differs from the column defaults on purpose: those also describe accounts
 * that existed before, and changing them means rebuilding the table.
 */
export const NEW_ACCOUNT_NOTIFICATION_SETTINGS = {
  minIntervalHours: 24,
  quietHoursEnabled: true,
};

const selectFields = {
  pushoverEnabled: true,
  pushoverUserKey: true,
  pushoverAppToken: true,
  telegramEnabled: true,
  telegramBotToken: true,
  telegramChatId: true,
  eventMaintenanceOverdue: true,
  eventMaintenanceDueSoon: true,
  eventMaintenanceLogged: true,
  eventExpenseAdded: true,
  eventOdometerReminder: true,
  eventInspectionDue: true,
  eventInsuranceExpiring: true,
  odometerReminderDays: true,
  deliveryImmediate: true,
  deliveryScheduled: true,
  scheduledTime: true,
  scheduledDays: true,
  minIntervalHours: true,
  quietHoursEnabled: true,
  quietHoursStart: true,
  quietHoursEnd: true,
  timezone: true,
  lastMaintenanceAlertAt: true,
  lastOdometerReminderAt: true,
  pushoverLastSentAt: true,
  pushoverLastError: true,
  pushoverLastErrorAt: true,
  telegramLastSentAt: true,
  telegramLastError: true,
  telegramLastErrorAt: true,
} as const;

export async function findNotificationSettings(
  userId: string,
): Promise<NotificationSettingsRecord | null> {
  return prisma.userNotificationSettings.findUnique({
    where: { userId },
    select: selectFields,
  });
}

/**
 * Returns the userId + locale (via preferences) + notification settings for
 * every active user that has notification settings with at least one channel enabled.
 * Used by the background scheduler to deliver alerts without a page request.
 */
export async function listUsersForNotificationScheduling(): Promise<
  Array<{
    userId: string;
    locale: "en" | "de";
    settings: NotificationSettingsRecord;
  }>
> {
  const rows = await prisma.userNotificationSettings.findMany({
    where: { user: { isActive: true } },
    select: {
      userId: true,
      ...selectFields,
      user: {
        select: {
          preferences: { select: { locale: true } },
        },
      },
    },
  });

  const result: Array<{
    userId: string;
    locale: "en" | "de";
    settings: NotificationSettingsRecord;
  }> = [];

  for (const { userId, user, ...settings } of rows) {
    if (getEnabledChannels(settings).length === 0) continue;
    if (
      !settings.eventMaintenanceOverdue &&
      !settings.eventMaintenanceDueSoon &&
      !settings.eventOdometerReminder &&
      !settings.eventInspectionDue &&
      !settings.eventInsuranceExpiring
    ) {
      continue;
    }

    const localeRaw = user.preferences?.locale;
    const locale: "en" | "de" = localeRaw === "en" ? "en" : "de";
    result.push({ userId, locale, settings });
  }

  return result;
}

export async function upsertNotificationSettings(
  userId: string,
  data: Omit<
    NotificationSettingsRecord,
    `last${string}At` | `${NotificationChannel}Last${string}`
  >,
) {
  return withDbRetry(() =>
    prisma.userNotificationSettings.upsert({
      where: { userId },
      create: {
        userId,
        ...data,
      },
      update: data,
    }),
  );
}

export async function touchMaintenanceAlertSent(userId: string) {
  return withDbRetry(() =>
    prisma.userNotificationSettings.update({
      where: { userId },
      data: { lastMaintenanceAlertAt: new Date() },
    }),
  );
}

export async function touchOdometerReminderSent(userId: string) {
  return withDbRetry(() =>
    prisma.userNotificationSettings.update({
      where: { userId },
      data: { lastOdometerReminderAt: new Date() },
    }),
  );
}

/** Remembers per channel when it last worked and why it last failed. */
export async function recordDispatchResult(userId: string, result: DispatchResult) {
  const at = new Date();
  const data: Prisma.UserNotificationSettingsUpdateInput = {};
  for (const channel of result.sentChannels) {
    data[`${channel}LastSentAt`] = at;
  }
  for (const { channel, error } of result.failures) {
    data[`${channel}LastError`] = error.slice(0, 500);
    data[`${channel}LastErrorAt`] = at;
  }
  return withDbRetry(() =>
    prisma.userNotificationSettings.update({ where: { userId }, data }),
  );
}
