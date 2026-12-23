"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  backUpNowAction,
  saveBackupSettingsAction,
  type DatabaseBackupResult,
} from "@/lib/actions/database-backup";
import type { BackupStatus } from "@/lib/services/database-backup";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useUserSettings } from "@/providers/UserSettingsProvider";

export function DatabaseBackupSettings({ status }: { status: BackupStatus }) {
  const t = useTranslations("pages.settings.databaseBackup");
  const locale = useLocale();
  const { settings } = useUserSettings();
  const [runState, runForm, running] = useFormAction<DatabaseBackupResult>(backUpNowAction, null);
  const [saveState, saveForm, saving] = useFormAction<DatabaseBackupResult>(
    saveBackupSettingsAction,
    null,
  );

  const time = (iso: string) =>
    new Date(iso).toLocaleString(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: settings.timezone,
    });
  const megabytes = (status.totalBytes / 1024 / 1024).toLocaleString(locale, {
    maximumFractionDigits: 1,
  });
  const { last, lastError } = status;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("lastBackup")}
        </p>
        <p className="mt-1 text-sm font-medium text-foreground">
          {last ? time(last.at) : t("never")}
        </p>
        <p className="mt-1 break-all text-xs text-muted-foreground">
          {t("stored", { count: status.count, size: megabytes, folder: status.directory })}
        </p>
      </div>

      {lastError ? (
        <Alert variant="error">
          {t("lastError", { time: time(lastError.at) })} {t(`errors.${lastError.code}`)}
        </Alert>
      ) : null}

      <ActionForm form={runForm} className="space-y-3">
        {/* A failed run is already shown above as the last error. */}
        {runState?.error === "forbidden" ? (
          <Alert variant="error">{t("errors.forbidden")}</Alert>
        ) : null}
        {runState?.ok ? <Alert variant="success">{t("done")}</Alert> : null}
        <Button type="submit" variant="secondary" disabled={running}>
          {running ? t("running") : t("backUpNow")}
        </Button>
      </ActionForm>

      <ActionForm form={saveForm} className="space-y-4 border-t border-border-subtle pt-5">
        {saveState?.error ? <Alert variant="error">{t(`errors.${saveState.error}`)}</Alert> : null}
        {saveState?.ok ? <Alert variant="success">{t("saved")}</Alert> : null}
        <div className="space-y-1.5">
          <Label htmlFor="backup-directory">{t("folder")}</Label>
          <Input
            id="backup-directory"
            name="directory"
            spellCheck={false}
            autoComplete="off"
            maxLength={500}
            placeholder={status.defaultDirectory}
            defaultValue={status.directory === status.defaultDirectory ? "" : status.directory}
          />
          <p className="text-xs text-muted-foreground">{t("folderHint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="backup-keep">{t("keep")}</Label>
          <Input
            id="backup-keep"
            name="keep"
            type="number"
            min={1}
            max={60}
            required
            defaultValue={status.keep}
          />
          <p className="text-xs text-muted-foreground">{t("keepHint")}</p>
        </div>
        <Button type="submit" disabled={saving}>
          {saving ? t("saving") : t("save")}
        </Button>
      </ActionForm>

      <p className="text-xs text-muted-foreground">{t("notIncluded")}</p>
    </div>
  );
}
