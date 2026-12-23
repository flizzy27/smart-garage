"use client";

import { useLocale, useTranslations } from "next-intl";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import {
  saveNotificationSettingsAction,
  testAllNotificationsAction,
  type NotificationActionResult,
} from "@/lib/actions/notifications";
import type { NotificationSettingsRecord } from "@/lib/repositories/notifications";
import { TIMEZONE_OPTIONS } from "@/lib/settings/types";
import { useUserSettings } from "@/providers/UserSettingsProvider";

const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

type Props = {
  initial: NotificationSettingsRecord | null;
};

function ToggleRow({
  id,
  label,
  description,
  defaultChecked,
  disabled,
}: {
  id: string;
  label: string;
  description?: string;
  defaultChecked?: boolean;
  disabled?: boolean;
}) {
  return (
    <label
      htmlFor={id}
      className={`flex items-start justify-between gap-4 rounded-lg border border-border px-4 py-3 ${
        disabled ? "opacity-60" : "cursor-pointer"
      }`}
    >
      <div>
        <span className="text-sm font-medium text-foreground">{label}</span>
        {description ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <input
        id={id}
        name={id}
        type="checkbox"
        defaultChecked={defaultChecked}
        disabled={disabled}
        className="mt-1 h-4 w-4 rounded border-border accent-accent"
      />
    </label>
  );
}

function ChannelState({
  sentAt,
  error,
  errorAt,
  timeZone,
}: {
  sentAt?: Date | null;
  error?: string | null;
  errorAt?: Date | null;
  timeZone?: string;
}) {
  const t = useTranslations("pages.settings.notifications");
  const locale = useLocale();
  if (!sentAt && !errorAt) return null;

  const format = (date: Date) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(date);
  const isFailing = errorAt && (!sentAt || errorAt > sentAt);

  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {sentAt ? <p>{t("lastSent", { date: format(sentAt) })}</p> : null}
      {errorAt ? (
        <p className={`break-words ${isFailing ? "text-danger" : ""}`}>
          {t("lastError", { date: format(errorAt), error: error ?? "" })}
        </p>
      ) : null}
    </div>
  );
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card shadow-sm ring-1 ring-black/[0.03] dark:ring-white/[0.04]">
      <div className="border-b border-border-subtle px-5 py-4">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {description ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="space-y-4 px-5 py-5">{children}</div>
    </section>
  );
}

export function NotificationSettings({ initial }: Props) {
  const t = useTranslations("pages.settings.notifications");
  const tErrors = useTranslations("actionErrors");
  const tDays = useTranslations("pages.settings.notifications.days");
  const { settings: userSettings } = useUserSettings();
  const scheduledDays = (initial?.scheduledDays ?? "MO,TU,WE,TH,FR,SA,SU").split(",");

  const [saveState, saveForm, saving] = useFormAction<NotificationActionResult>(saveNotificationSettingsAction, null);
  const [testState, testForm, testing] = useFormAction<NotificationActionResult>(testAllNotificationsAction, null);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-foreground">{t("testAllTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("testAllDescription")}</p>
        </div>
        <ActionForm form={testForm}>
          <Button type="submit" disabled={testing}>
            {testing ? t("sending") : t("testAllButton")}
          </Button>
        </ActionForm>
      </div>

      {testState?.error ? <Alert variant="error">{tErrors(testState.error)}</Alert> : null}
      {testState?.ok ? (
        <Alert variant="success">
          {t("testSuccessChannels", {
            channels: (testState.sentChannels ?? []).join(", "),
          })}
        </Alert>
      ) : null}
      {testState?.partialErrors?.length ? (
        <Alert variant="error">{testState.partialErrors.join("; ")}</Alert>
      ) : null}

      <ActionForm id="notification-settings-form" form={saveForm} className="space-y-6">
        {saveState?.error ? <Alert variant="error">{tErrors(saveState.error)}</Alert> : null}
        {saveState?.ok ? <Alert variant="success">{t("saved")}</Alert> : null}

        <input
          type="hidden"
          name="eventMaintenanceLogged"
          value="off"
        />
        <input type="hidden" name="eventExpenseAdded" value="off" />

        <SectionCard title={t("channelsTitle")} description={t("channelsDescription")}>
          <details className="rounded-lg border border-border bg-muted/20" open={initial?.pushoverEnabled ?? false}>
            <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium text-foreground">
              <span className="inline-flex w-full items-center justify-between gap-3">
                <span>{t("pushoverEnabled")}</span>
                <span className="text-xs text-muted-foreground">v</span>
              </span>
            </summary>
            <div className="space-y-4 border-t border-border-subtle px-4 py-4">
              <ToggleRow
                id="pushoverEnabled"
                label={t("pushoverEnabled")}
                description={t("pushoverChannelHint")}
                defaultChecked={initial?.pushoverEnabled ?? false}
              />
              <ChannelState
                sentAt={initial?.pushoverLastSentAt}
                error={initial?.pushoverLastError}
                errorAt={initial?.pushoverLastErrorAt}
                timeZone={initial?.timezone}
              />
              <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="pushoverUserKey">{t("pushoverUserKey")}</Label>
                <Input
                  id="pushoverUserKey"
                  name="pushoverUserKey"
                  type="password"
                  defaultValue={initial?.pushoverUserKey ?? ""}
                  autoComplete="off"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pushoverAppToken">{t("pushoverAppToken")}</Label>
                <Input
                  id="pushoverAppToken"
                  name="pushoverAppToken"
                  type="password"
                  defaultValue={initial?.pushoverAppToken ?? ""}
                  autoComplete="off"
                />
              </div>
              </div>
            </div>
          </details>

          <details className="rounded-lg border border-border bg-muted/20" open={initial?.telegramEnabled ?? false}>
            <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium text-foreground">
              <span className="inline-flex w-full items-center justify-between gap-3">
                <span>{t("telegramEnabled")}</span>
                <span className="text-xs text-muted-foreground">v</span>
              </span>
            </summary>
            <div className="space-y-4 border-t border-border-subtle px-4 py-4">
              <ToggleRow
                id="telegramEnabled"
                label={t("telegramEnabled")}
                description={t("telegramChannelHint")}
                defaultChecked={initial?.telegramEnabled ?? false}
              />
              <ChannelState
                sentAt={initial?.telegramLastSentAt}
                error={initial?.telegramLastError}
                errorAt={initial?.telegramLastErrorAt}
                timeZone={initial?.timezone}
              />
              <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="telegramBotToken">{t("telegramBotToken")}</Label>
                <Input
                  id="telegramBotToken"
                  name="telegramBotToken"
                  type="password"
                  defaultValue={initial?.telegramBotToken ?? ""}
                  autoComplete="off"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="telegramChatId">{t("telegramChatId")}</Label>
                <Input
                  id="telegramChatId"
                  name="telegramChatId"
                  type="password"
                  defaultValue={initial?.telegramChatId ?? ""}
                  autoComplete="off"
                />
              </div>
              </div>
            </div>
          </details>
        </SectionCard>

        <SectionCard title={t("eventsTitle")} description={t("eventsDescription")}>
          <div className="space-y-3">
            <ToggleRow
              id="eventMaintenanceOverdue"
              label={t("eventMaintenanceOverdue")}
              description={t("eventMaintenanceOverdueHint")}
              defaultChecked={initial?.eventMaintenanceOverdue ?? true}
            />
            <ToggleRow
              id="eventMaintenanceDueSoon"
              label={t("eventMaintenanceDueSoon")}
              description={t("eventMaintenanceDueSoonHint")}
              defaultChecked={initial?.eventMaintenanceDueSoon ?? true}
            />
            <ToggleRow
              id="eventInspectionDue"
              label={t("eventInspectionDue")}
              description={t("eventInspectionDueHint")}
              defaultChecked={initial?.eventInspectionDue ?? true}
            />
            <ToggleRow
              id="eventInsuranceExpiring"
              label={t("eventInsuranceExpiring")}
              description={t("eventInsuranceExpiringHint")}
              defaultChecked={initial?.eventInsuranceExpiring ?? true}
            />
          </div>
        </SectionCard>

        <SectionCard
          title={t("odometerReminderTitle")}
          description={t("odometerReminderDescription")}
        >
          <ToggleRow
            id="eventOdometerReminder"
            label={t("eventOdometerReminder")}
            description={t("eventOdometerReminderHint")}
            defaultChecked={initial?.eventOdometerReminder ?? false}
          />
          <div className="grid gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="odometerReminderDays">{t("odometerReminderDays")}</Label>
              <Select
                id="odometerReminderDays"
                name="odometerReminderDays"
                defaultValue={String(initial?.odometerReminderDays ?? 7)}
              >
                <option value="1">{t("odometerEvery1d")}</option>
                <option value="3">{t("odometerEvery3d")}</option>
                <option value="7">{t("odometerEvery7d")}</option>
                <option value="14">{t("odometerEvery14d")}</option>
                <option value="30">{t("odometerEvery30d")}</option>
                <option value="60">{t("odometerEvery60d")}</option>
              </Select>
              <p className="text-xs text-muted-foreground">
                {t("odometerReminderDaysHint")}
              </p>
            </div>
          </div>
        </SectionCard>

        <SectionCard title={t("deliveryTitle")} description={t("deliveryDescription")}>
          <div className="space-y-3">
            <ToggleRow
              id="deliveryImmediate"
              label={t("deliveryImmediate")}
              description={t("deliveryImmediateHint")}
              defaultChecked={initial?.deliveryImmediate ?? true}
            />
            <ToggleRow
              id="deliveryScheduled"
              label={t("deliveryScheduled")}
              description={t("deliveryScheduledHint")}
              defaultChecked={initial?.deliveryScheduled ?? false}
            />
          </div>

          <div className="grid gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="scheduledTime">{t("scheduledTime")}</Label>
              <Input
                id="scheduledTime"
                name="scheduledTime"
                type="time"
                defaultValue={initial?.scheduledTime ?? "08:00"}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="minIntervalHours">{t("minIntervalHours")}</Label>
              <Select
                id="minIntervalHours"
                name="minIntervalHours"
                defaultValue={String(initial?.minIntervalHours ?? 24)}
              >
                <option value="0">{t("intervalImmediate")}</option>
                <option value="1">{t("interval1h")}</option>
                <option value="6">{t("interval6h")}</option>
                <option value="12">{t("interval12h")}</option>
                <option value="24">{t("interval24h")}</option>
                <option value="168">{t("interval7d")}</option>
              </Select>
              <p className="text-xs text-muted-foreground">{t("minIntervalHint")}</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t("scheduledDays")}</Label>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => (
                <label
                  key={day}
                  className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    name="scheduledDays"
                    value={day}
                    defaultChecked={scheduledDays.includes(day)}
                    className="h-4 w-4 accent-accent"
                  />
                  {tDays(day)}
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-3 border-t border-border-subtle pt-4">
            <ToggleRow
              id="quietHoursEnabled"
              label={t("quietHoursEnabled")}
              description={t("quietHoursHint")}
              defaultChecked={initial?.quietHoursEnabled ?? true}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="quietHoursStart">{t("quietHoursStart")}</Label>
                <Input
                  id="quietHoursStart"
                  name="quietHoursStart"
                  type="time"
                  defaultValue={initial?.quietHoursStart ?? "22:00"}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="quietHoursEnd">{t("quietHoursEnd")}</Label>
                <Input
                  id="quietHoursEnd"
                  name="quietHoursEnd"
                  type="time"
                  defaultValue={initial?.quietHoursEnd ?? "07:00"}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-border-subtle pt-4">
            <Label htmlFor="timezoneDisplay">{t("timezone")}</Label>
            <Select
              id="timezoneDisplay"
              name="timezone"
              defaultValue={initial?.timezone ?? userSettings.timezone}
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">{t("timezoneHint")}</p>
          </div>
        </SectionCard>

        <Button type="submit" disabled={saving}>
          {saving ? t("saving") : t("save")}
        </Button>
      </ActionForm>

      <div className="sticky bottom-4 z-10 flex justify-end lg:hidden">
        <Button
          type="submit"
          form="notification-settings-form"
          disabled={saving}
          className="shadow-lg"
        >
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
    </div>
  );
}
