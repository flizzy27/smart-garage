"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ActionForm, SubmitFailureAlert, useFormAction } from "@/components/ui/ActionForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDeleteButton } from "@/components/ui/ConfirmDeleteButton";
import { Modal } from "@/components/ui/Modal";
import { FuelFields, type FuelVehicleOption } from "@/components/fuel/FuelFields";
import { useOdometerCheck } from "@/components/vehicles/useOdometerCheck";
import { formatCalendarDate } from "@/lib/regional/date";
import {
  createFuelEntryAction,
  deleteFuelEntryAction,
  updateFuelEntryAction,
  type FuelActionResult,
} from "@/lib/actions/fuel";
import { formatEuros } from "@/lib/money";
import {
  formatVolumeValue,
  pricePerVolumeUnit,
  volumeUnitLabel,
} from "@/lib/regional/volume";
import { useUserSettings } from "@/providers/UserSettingsProvider";
import type { SerializedFuelEntry } from "@/lib/repositories/fuel";

type Props = {
  entries: SerializedFuelEntry[];
  vehicles: FuelVehicleOption[];
  defaultVehicleId?: string;
};

export function FuelLibrary({ entries, vehicles, defaultVehicleId }: Props) {
  const t = useTranslations("fuel");
  const tErrors = useTranslations("actionErrors");
  const locale = useLocale();
  const { settings } = useUserSettings();
  const volumeUnit = settings.volumeUnit;
  const volumeLabel = volumeUnitLabel(volumeUnit);
  const [createState, createForm, creating] = useFormAction<FuelActionResult>(createFuelEntryAction, null);
  const [editing, setEditing] = useState<SerializedFuelEntry | null>(null);
  const checkOdometer = useOdometerCheck(
    (id) => vehicles.find((v) => v.id === id)?.currentKm,
    { date: "filledAt" },
  );
  const [deleteState, deleteForm, deleting] = useFormAction<FuelActionResult>(deleteFuelEntryAction, null);

  return (
    <div className="space-y-6">
      <ActionForm
        form={createForm}
        confirm={checkOdometer}
        className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm"
      >
        <div>
          <h2 className="text-sm font-semibold text-foreground">{t("addTitle")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("addHint")}</p>
        </div>

        {createState?.error ? <Alert variant="error">{tErrors(createState.error)}</Alert> : null}
        {createState?.ok ? <Alert variant="success">{t("added")}</Alert> : null}

        <FuelFields idPrefix="fuel" vehicles={vehicles} defaultVehicleId={defaultVehicleId} />
        <Button type="submit" disabled={creating}>
          {creating ? t("saving") : t("save")}
        </Button>
      </ActionForm>

      {deleteState?.ok ? <Alert variant="success">{t("deleted")}</Alert> : null}
      {deleteState?.error ? (
        <Alert variant="error">{tErrors(deleteState.error)}</Alert>
      ) : null}
      <SubmitFailureAlert failure={deleteForm.failure} />

      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("listTitle")}</h2>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {entry.stationName || t("fillUp")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {entry.vehicleName} · {formatCalendarDate(entry.filledAt, locale)}
                    {entry.liters != null
                      ? ` · ${formatVolumeValue(entry.liters, locale, volumeUnit)} ${volumeLabel}`
                      : ""}
                    {entry.liters != null && entry.liters > 0
                      ? ` · ${formatEuros(
                          pricePerVolumeUnit(
                            entry.totalCostCents / entry.liters,
                            volumeUnit,
                          ),
                          locale,
                          entry.currency,
                        )}/${volumeLabel}`
                      : ""}
                    {entry.isFullTank ? "" : ` · ${t("partial")}`}
                    {entry.missedPrevious ? ` · ${t("missedPrevious")}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold tabular-nums">
                    {formatEuros(entry.totalCostCents, locale, entry.currency)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    onClick={() => setEditing(entry)}
                  >
                    {t("edit")}
                  </Button>
                  <ConfirmDeleteButton
                    form={deleteForm}
                    pending={deleting}
                    fields={{ entryId: entry.id }}
                    label={t("delete")}
                    subject={[
                      entry.stationName || t("fillUp"),
                      formatCalendarDate(entry.filledAt, locale),
                      formatEuros(entry.totalCostCents, locale, entry.currency),
                    ].join(" · ")}
                    consequence={entry.odometerKm != null ? t("deleteOdometer") : undefined}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {editing ? (
        <EditFuelDialog
          key={editing.id}
          entry={editing}
          vehicles={vehicles}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function EditFuelDialog({
  entry,
  vehicles,
  onClose,
}: {
  entry: SerializedFuelEntry;
  vehicles: FuelVehicleOption[];
  onClose: () => void;
}) {
  const t = useTranslations("fuel");
  const tErrors = useTranslations("actionErrors");
  const checkOdometer = useOdometerCheck(
    (id) => vehicles.find((v) => v.id === id)?.currentKm,
    { date: "filledAt" },
  );
  const [state, form, pending] = useFormAction<FuelActionResult>(async (prev, formData) => {
    const result = await updateFuelEntryAction(prev, formData);
    if (result.ok) onClose();
    return result;
  }, null);

  return (
    <Modal open onClose={onClose} title={t("editTitle")}>
      <ActionForm form={form} confirm={checkOdometer} className="space-y-4">
        {state?.error ? <Alert variant="error">{tErrors(state.error)}</Alert> : null}
        <input type="hidden" name="entryId" value={entry.id} />
        <FuelFields idPrefix="fuel-edit" vehicles={vehicles} entry={entry} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? t("saving") : t("save")}
          </Button>
        </div>
      </ActionForm>
    </Modal>
  );
}
