"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Receipts } from "@/components/documents/Receipts";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmButton, formDataOf } from "@/components/ui/ConfirmButton";
import { Modal } from "@/components/ui/Modal";
import { FuelFields } from "@/components/fuel/FuelFields";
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
import type { Receipt } from "@/lib/repositories/documents";
import type { SerializedFuelEntry } from "@/lib/repositories/fuel";
import type { VehicleOption } from "@/lib/repositories/vehicles";

type Props = {
  entries: SerializedFuelEntry[];
  vehicles: VehicleOption[];
  defaultVehicleId?: string;
  receipts: Record<string, Receipt[]>;
};

export function FuelLibrary({ entries, vehicles, defaultVehicleId, receipts }: Props) {
  const t = useTranslations("fuel");
  const tErrors = useTranslations("actionErrors");
  const locale = useLocale();
  const { settings } = useUserSettings();
  const volumeUnit = settings.volumeUnit;
  const volumeLabel = volumeUnitLabel(volumeUnit);
  const [createState, createForm, creating] = useFormAction<FuelActionResult>(createFuelEntryAction, null);
  const [editing, setEditing] = useState<SerializedFuelEntry | null>(null);
  const checkOdometer = useOdometerCheck(
    (id) => vehicles.find((v) => v.id === id)?.odometerKm,
    { date: "filledAt" },
  );

  const editable = vehicles.filter((vehicle) => vehicle.canEdit);
  const canEdit = (vehicleId: string) => editable.some((vehicle) => vehicle.id === vehicleId);

  return (
    <div className="space-y-6">
      {editable.length > 0 ? (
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

          <FuelFields idPrefix="fuel" vehicles={editable} defaultVehicleId={defaultVehicleId} />
          <Button type="submit" disabled={creating}>
            {creating ? t("saving") : t("save")}
          </Button>
        </ActionForm>
      ) : null}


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
                  <Receipts
                    receipts={receipts[entry.id]}
                    // Receipts are private to the owner.
                    attachTo={
                      vehicles.some((vehicle) => vehicle.id === entry.vehicleId && vehicle.isOwner)
                        ? { vehicleId: entry.vehicleId, fuelEntryId: entry.id }
                        : undefined
                    }
                  />
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold tabular-nums">
                    {formatEuros(entry.totalCostCents, locale, entry.currency)}
                  </span>
                  {canEdit(entry.vehicleId) ? (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-8 px-2 text-xs"
                        onClick={() => setEditing(entry)}
                      >
                        {t("edit")}
                      </Button>
                      <ConfirmButton
                        label={t("delete")}
                        className="h-8 px-2 text-xs"
                        subject={[
                          entry.stationName || t("fillUp"),
                          formatCalendarDate(entry.filledAt, locale),
                          formatEuros(entry.totalCostCents, locale, entry.currency),
                        ].join(" · ")}
                        consequence={entry.odometerKm != null ? t("deleteOdometer") : undefined}
                        action={() => deleteFuelEntryAction(null, formDataOf({ entryId: entry.id }))}
                      />
                    </>
                  ) : null}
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
          vehicles={editable}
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
  vehicles: VehicleOption[];
  onClose: () => void;
}) {
  const t = useTranslations("fuel");
  const tErrors = useTranslations("actionErrors");
  const checkOdometer = useOdometerCheck(
    (id) => vehicles.find((v) => v.id === id)?.odometerKm,
    { editing: true },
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
