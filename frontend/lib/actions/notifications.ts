"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import type { Locale } from "@/lib/i18n/routing";
import {
  saveNotificationSettings,
  testAllNotificationsForCurrentUser,
} from "@/lib/services/notifications";
import {
  notificationSettingsSchema,
  parseScheduledDays,
} from "@/lib/validations/notifications";
import { actionErrorCode, type ActionErrorCode } from "@/lib/forms/action-error";

export type NotificationActionResult = {
  ok: boolean;
  error?: ActionErrorCode;
  sentChannels?: string[];
  partialErrors?: string[];
};

function parseSettingsForm(formData: FormData) {
  return notificationSettingsSchema.parse({
    pushoverEnabled: formData.get("pushoverEnabled") === "on",
    pushoverUserKey: formData.get("pushoverUserKey") || null,
    pushoverAppToken: formData.get("pushoverAppToken") || null,
    telegramEnabled: formData.get("telegramEnabled") === "on",
    telegramBotToken: formData.get("telegramBotToken") || null,
    telegramChatId: formData.get("telegramChatId") || null,
    eventMaintenanceOverdue: formData.get("eventMaintenanceOverdue") === "on",
    eventMaintenanceDueSoon: formData.get("eventMaintenanceDueSoon") === "on",
    eventMaintenanceLogged: formData.get("eventMaintenanceLogged") === "on",
    eventExpenseAdded: formData.get("eventExpenseAdded") === "on",
    eventOdometerReminder: formData.get("eventOdometerReminder") === "on",
    eventInspectionDue: formData.get("eventInspectionDue") === "on",
    eventInsuranceExpiring: formData.get("eventInsuranceExpiring") === "on",
    odometerReminderDays: formData.get("odometerReminderDays") || 7,
    deliveryImmediate: formData.get("deliveryImmediate") === "on",
    deliveryScheduled: formData.get("deliveryScheduled") === "on",
    scheduledTime: formData.get("scheduledTime") || null,
    scheduledDays: parseScheduledDays(formData),
    minIntervalHours: formData.get("minIntervalHours") || 24,
    quietHoursEnabled: formData.get("quietHoursEnabled") === "on",
    quietHoursStart: formData.get("quietHoursStart") || null,
    quietHoursEnd: formData.get("quietHoursEnd") || null,
    timezone: formData.get("timezone") || "Europe/Berlin",
  });
}

function revalidateSettingsPaths() {
  revalidatePath("/settings");
  revalidatePath("/settings/notifications");
}

export async function saveNotificationSettingsAction(
  _prev: NotificationActionResult | null,
  formData: FormData,
): Promise<NotificationActionResult> {
  try {
    const parsed = parseSettingsForm(formData);
    await saveNotificationSettings(parsed);
    revalidateSettingsPaths();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function testAllNotificationsAction(
  _prev: NotificationActionResult | null,
): Promise<NotificationActionResult> {
  try {
    const locale = (await getLocale()) as Locale;
    const result = await testAllNotificationsForCurrentUser(locale);
    revalidateSettingsPaths();

    if (!result.ok) {
      const code = actionErrorCode(new Error(result.error));
      // Anything unknown is the provider's own answer: useful, but not ours to translate.
      return code === "failed"
        ? { ok: false, error: "sendFailed", partialErrors: [result.error] }
        : { ok: false, error: code };
    }

    return {
      ok: true,
      sentChannels: result.sentChannels,
      partialErrors: result.errors.length > 0 ? result.errors : undefined,
    };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}
