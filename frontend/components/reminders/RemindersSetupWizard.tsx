"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { setupWarningAction } from "@/lib/actions/maintenance";
import { CIRCA_MONTHS_OPTIONS } from "@/lib/maintenance/setup-estimate";
import { submitFailure } from "@/lib/forms/submit-failure";
import { todayIsoDate } from "@/lib/regional/date";
import { formatDistance } from "@/lib/regional/distance";
import type { SerializedSchedule } from "@/lib/repositories/maintenance";
import { Modal } from "@/components/ui/Modal";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useUserSettings } from "@/providers/UserSettingsProvider";

type RemindersSetupWizardProps = {
  open: boolean;
  onClose: () => void;
  queue: SerializedSchedule[];
};

export function RemindersSetupWizard({ open, onClose, queue }: RemindersSetupWizardProps) {
  const t = useTranslations("reminders.setup");
  const tReminders = useTranslations("reminders");
  const tErrors = useTranslations("actionErrors");
  const { settings } = useUserSettings();
  const router = useRouter();
  const today = todayIsoDate(settings.timezone);
  const [exactDate, setExactDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Saving also refreshes `queue`, so remember what was handled, not a position.
  const [handledIds, setHandledIds] = useState<Set<string>>(() => new Set());

  const remaining = queue.filter((item) => !handledIds.has(item.id));
  const current = remaining[0] ?? null;
  const progress = handledIds.size + 1;
  const total = handledIds.size + remaining.length;

  const resetAndClose = () => {
    setHandledIds(new Set());
    setError(null);
    onClose();
  };

  const advance = () => {
    setError(null);
    setExactDate(today);
    if (remaining.length <= 1) {
      resetAndClose();
      router.refresh();
      return;
    }
    setHandledIds((ids) => new Set(ids).add(current.id));
  };

  const runAction = (
    action: "done" | "circa" | "unknown" | "skip",
    extra?: { performedAt?: string; circaMonthsAgo?: number },
  ) => {
    if (!current) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await setupWarningAction({
          scheduleId: current.id,
          vehicleId: current.vehicleId,
          action,
          performedAt: extra?.performedAt,
          circaMonthsAgo: extra?.circaMonthsAgo,
        });
        if (result.ok) advance();
        else setError(tErrors(result.error ?? "failed"));
      } catch (failure) {
        setError(tErrors(submitFailure(failure)));
      }
    });
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title={t("title")}
      description={
        current
          ? t("progress", { current: progress, total })
          : t("complete")
      }
      size="lg"
    >
      {!current ? (
        <div className="space-y-4 py-4 text-center">
          <p className="text-sm text-muted-foreground">{t("complete")}</p>
          <Button type="button" onClick={resetAndClose}>
            {t("close")}
          </Button>
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <p className="text-lg font-semibold text-foreground">{current.name}</p>
            <p className="text-sm text-muted-foreground">{current.vehicleName}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              {current.dueStatus === "OVERDUE"
                ? t("statusOverdue")
                : current.dueStatus === "DUE_SOON"
                  ? t("statusDueSoon")
                  : t("statusUnset")}
              {current.dueInDays != null
                ? ` · ${tReminders(current.dueInDays < 0 ? "overdueByDays" : "dueInDays", {
                    days: Math.abs(current.dueInDays),
                  })}`
                : ""}
              {current.dueInKm != null
                ? ` · ${tReminders(current.dueInKm < 0 ? "overdueByKm" : "dueInKm", {
                    km: formatDistance(
                      Math.abs(current.dueInKm),
                      settings.locale,
                      settings.distanceUnit,
                    ),
                  })}`
                : ""}
            </p>
          </div>

          {error ? <Alert variant="error">{error}</Alert> : null}

          <div className="space-y-2">
            <Label htmlFor="setup-exact-date">{t("exactDate")}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="setup-exact-date"
                type="date"
                value={exactDate}
                onChange={(e) => setExactDate(e.target.value)}
                className="max-w-[11rem]"
              />
              <Button
                type="button"
                disabled={pending}
                onClick={() => runAction("done", { performedAt: exactDate })}
              >
                {t("done")}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("circaTitle")}
            </p>
            <div className="flex flex-wrap gap-2">
              {CIRCA_MONTHS_OPTIONS.map((months) => (
                <Button
                  key={months}
                  type="button"
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  disabled={pending}
                  onClick={() => runAction("circa", { circaMonthsAgo: months })}
                >
                  {t(`circaMonths.${months}` as "circaMonths.3")}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-4">
            <Button
              type="button"
              variant="secondary"
              className="px-3 py-1.5 text-xs"
              disabled={pending}
              onClick={() => runAction("unknown")}
            >
              {t("unknown")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="px-3 py-1.5 text-xs"
              disabled={pending}
              onClick={() => runAction("skip")}
            >
              {t("skipService")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="ml-auto px-3 py-1.5 text-xs"
              disabled={pending}
              onClick={advance}
            >
              {t("later")}
            </Button>
          </div>

          <p className="text-[11px] text-muted-foreground">{t("unknownHint")}</p>
        </div>
      )}
    </Modal>
  );
}
