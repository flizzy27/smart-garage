import { sendPushoverNotification } from "@/lib/notifications/pushover";
import {
  escapeTelegramHtml,
  sendTelegramNotification,
} from "@/lib/notifications/telegram";
import type { NotificationSettingsRecord } from "@/lib/repositories/notifications";

export type NotificationPayload = {
  title: string;
  message: string;
  priority?: -2 | -1 | 0 | 1 | 2;
};

export type NotificationChannel = "pushover" | "telegram";

export type DispatchResult = {
  sentChannels: NotificationChannel[];
  failures: { channel: NotificationChannel; error: string }[];
};

export const CHANNEL_NAMES: Record<NotificationChannel, string> = {
  pushover: "Pushover",
  telegram: "Telegram",
};

export function getEnabledChannels(settings: NotificationSettingsRecord) {
  const channels: NotificationChannel[] = [];

  if (
    settings.pushoverEnabled &&
    settings.pushoverUserKey &&
    settings.pushoverAppToken
  ) {
    channels.push("pushover");
  }

  if (
    settings.telegramEnabled &&
    settings.telegramBotToken &&
    settings.telegramChatId
  ) {
    channels.push("telegram");
  }

  return channels;
}

/**
 * Says why a request failed. Leaves out the message, because it can contain the
 * request URL and with it the Telegram bot token.
 */
function failureReason(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  const { code } = (error.cause ?? {}) as { code?: unknown };
  return typeof code === "string" ? code : error.name;
}

export async function dispatchToEnabledChannels(
  settings: NotificationSettingsRecord,
  payload: NotificationPayload,
): Promise<DispatchResult> {
  const sentChannels: DispatchResult["sentChannels"] = [];
  const failures: DispatchResult["failures"] = [];

  const tasks: Promise<void>[] = [];

  if (
    settings.pushoverEnabled &&
    settings.pushoverUserKey &&
    settings.pushoverAppToken
  ) {
    tasks.push(
      sendPushoverNotification({
        userKey: settings.pushoverUserKey,
        appToken: settings.pushoverAppToken,
        title: payload.title,
        message: payload.message,
        priority: payload.priority,
      }).then(
        (result) => {
          if (result.ok) {
            sentChannels.push("pushover");
          } else {
            failures.push({ channel: "pushover", error: result.error });
          }
        },
        (error: unknown) => {
          failures.push({ channel: "pushover", error: `request failed (${failureReason(error)})` });
        },
      ),
    );
  }

  if (
    settings.telegramEnabled &&
    settings.telegramBotToken &&
    settings.telegramChatId
  ) {
    tasks.push(
      sendTelegramNotification({
        botToken: settings.telegramBotToken,
        chatId: settings.telegramChatId,
        text: `<b>${escapeTelegramHtml(payload.title)}</b>\n${escapeTelegramHtml(payload.message)}`,
      }).then(
        (result) => {
          if (result.ok) {
            sentChannels.push("telegram");
          } else {
            failures.push({ channel: "telegram", error: result.error });
          }
        },
        (error: unknown) => {
          failures.push({ channel: "telegram", error: `request failed (${failureReason(error)})` });
        },
      ),
    );
  }

  await Promise.all(tasks);

  for (const { channel, error } of failures) {
    console.error(`[notifications] ${CHANNEL_NAMES[channel]}: ${error}`);
  }

  return { sentChannels, failures };
}
