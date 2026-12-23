"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ImportBackupResult } from "@/app/api/import/route";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { postUpload } from "@/lib/storage/post-upload";

export function ExportSettings() {
  const t = useTranslations("pages.settings.export");
  const router = useRouter();
  const [state, form, pending] = useFormAction<ImportBackupResult>(async (_prev, formData) => {
    const file = formData.get("backupFile");
    if (!(file instanceof File) || file.size === 0) return { ok: false, error: "noFile" };
    const result = await postUpload<ImportBackupResult>("/api/import", file, "importFailed");
    if (result.ok) router.refresh();
    return result;
  }, null);

  const linkClass =
    "inline-flex items-center justify-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted";

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row">
          <a
            href="/api/export?format=json"
            download
            aria-describedby="backup-secrets"
            className={linkClass}
          >
            {t("downloadJson")}
          </a>
          <a href="/api/export?format=csv" download className={linkClass}>
            {t("downloadCsv")}
          </a>
        </div>
        <p id="backup-secrets" className="text-sm text-foreground">
          {t("secretsHint")}
        </p>
      </div>

      <ActionForm form={form} className="space-y-4 border-t border-border-subtle pt-5">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{t("importTitle")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t("importDescription")}</p>
        </div>

        {state?.error ? (
          <Alert variant="error">{t(`errors.${state.error}`)}</Alert>
        ) : null}
        {state?.ok ? (
          <Alert variant="success">
            {t("imported", {
              vehicles: state.summary?.vehicles ?? 0,
              records: state.summary?.maintenanceRecords ?? 0,
              documents: state.summary?.documents ?? 0,
            })}
            {state.summary?.skipped ? (
              <p className="mt-1">{t("importSkipped", { count: state.summary.skipped })}</p>
            ) : null}
            {state.summary?.missingFiles ? (
              <p className="mt-1">
                {t("importMissingFiles", { count: state.summary.missingFiles })}
              </p>
            ) : null}
          </Alert>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="space-y-2">
            <Label htmlFor="backupFile">{t("backupFile")}</Label>
            <Input
              id="backupFile"
              name="backupFile"
              type="file"
              accept="application/json,.json"
              required
            />
            <p className="text-xs text-danger">{t("importWarning")}</p>
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? t("importing") : t("importBackup")}
          </Button>
        </div>
      </ActionForm>
    </div>
  );
}
