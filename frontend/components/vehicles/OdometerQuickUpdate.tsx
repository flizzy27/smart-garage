"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Alert } from "@/components/ui/Alert";
import {
  updateOdometerAction,
  type OdometerActionResult,
} from "@/lib/actions/odometer";
import {
  distanceUnitLabel,
  formDistanceValue,
  formatDistance,
} from "@/lib/regional/distance";
import { useOdometerCheck } from "@/components/vehicles/useOdometerCheck";
import { useUserSettings } from "@/providers/UserSettingsProvider";

type OdometerQuickUpdateProps = {
  vehicleId: string;
  currentKm: number;
  locale: string;
  compact?: boolean;
};

export function OdometerQuickUpdate({
  vehicleId,
  currentKm,
  locale,
  compact = false,
}: OdometerQuickUpdateProps) {
  const t = useTranslations("vehicles.odometer");
  const { settings } = useUserSettings();
  const distanceUnit = settings.distanceUnit;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const actionWithClose = useCallback(
    async (prev: OdometerActionResult | null, formData: FormData) => {
      const result = await updateOdometerAction(prev, formData);
      if (result?.ok) {
        setOpen(false);
        router.refresh();
      }
      return result;
    },
    [router],
  );
  const checkOdometer = useOdometerCheck(() => currentKm, { odometer: "currentOdometerKm" });
  const [state, form, pending] = useFormAction<OdometerActionResult>(actionWithClose, null);

  if (compact && !open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group inline-flex max-w-full flex-wrap items-center gap-x-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-sm transition hover:border-accent/40"
      >
        <span className="tabular-nums font-semibold text-foreground">
          {formatDistance(currentKm, locale, distanceUnit)}
        </span>
        <span className="text-xs text-accent opacity-0 transition group-hover:opacity-100">
          {t("update")}
        </span>
      </button>
    );
  }

  return (
    <div className={compact ? "mt-2" : ""}>
      {state?.error ? (
        <Alert variant="error">{t(`errors.${state.error}` as "errors.unknown")}</Alert>
      ) : null}
      {state?.ok ? (
        <Alert variant="success">{t("saved")}</Alert>
      ) : null}
      <ActionForm form={form} confirm={checkOdometer} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <input type="hidden" name="distanceUnit" value={distanceUnit} />
        <input type="hidden" name="storedOdometerKm" value={currentKm} />
        <div className="space-y-1">
          <Label htmlFor={`odometer-${vehicleId}`}>
            {t("label")} ({distanceUnitLabel(distanceUnit)})
          </Label>
          <Input
            id={`odometer-${vehicleId}`}
            name="currentOdometerKm"
            type="number"
            min={0}
            required
            defaultValue={formDistanceValue(currentKm, distanceUnit)}
            className="w-36"
          />
        </div>
        <Button type="submit" className="px-3 py-1.5 text-xs" disabled={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
        {compact ? (
          <Button type="button" variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
        ) : null}
      </ActionForm>
    </div>
  );
}
