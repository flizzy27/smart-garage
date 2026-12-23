"use client";

import { useLocale, useTranslations } from "next-intl";
import { ActionForm, SubmitFailureAlert, useFormAction } from "@/components/ui/ActionForm";
import { Receipts } from "@/components/documents/Receipts";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import {
  createFuelEntryAction,
  deleteFuelEntryAction,
  type FuelActionResult,
} from "@/lib/actions/fuel";
import { formatEuros } from "@/lib/money";
import { distanceUnitLabel } from "@/lib/regional/distance";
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
  const distanceUnit = settings.distanceUnit;
  const volumeUnit = settings.volumeUnit;
  const volumeLabel = volumeUnitLabel(volumeUnit);
  const [createState, createForm, creating] = useFormAction<FuelActionResult>(createFuelEntryAction, null);
  const [deleteState, deleteForm] = useFormAction<FuelActionResult>(deleteFuelEntryAction, null);

  const editable = vehicles.filter((vehicle) => vehicle.canEdit);
  const canEdit = (vehicleId: string) => editable.some((vehicle) => vehicle.id === vehicleId);

  return (
    <div className="space-y-6">
      {editable.length > 0 ? (
        <ActionForm
          form={createForm}
          className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm"
        >
          <div>
            <h2 className="text-sm font-semibold text-foreground">{t("addTitle")}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("addHint")}</p>
          </div>

          {createState?.error ? <Alert variant="error">{tErrors(createState.error)}</Alert> : null}
          {createState?.ok ? <Alert variant="success">{t("added")}</Alert> : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="currency" value={settings.currency} />
            <input type="hidden" name="distanceUnit" value={distanceUnit} />
            <input type="hidden" name="volumeUnit" value={volumeUnit} />
            <div className="space-y-2">
              <Label htmlFor="fuel-vehicle" required>
                {t("vehicle")}
              </Label>
              <Select
                id="fuel-vehicle"
                name="vehicleId"
                required
                defaultValue={defaultVehicleId ?? editable[0]?.id ?? ""}
              >
                {editable.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicle.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="fuel-date" required>
                {t("date")}
              </Label>
              <Input
                id="fuel-date"
                name="filledAt"
                type="date"
                required
                defaultValue={new Date().toISOString().slice(0, 10)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fuel-liters">{t("volume", { unit: volumeLabel })}</Label>
              <Input id="fuel-liters" name="liters" type="number" min={0} step="0.01" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fuel-amount" required>
                {t("amount")}
              </Label>
              <Input
                id="fuel-amount"
                name="amountEuros"
                type="number"
                min={0}
                step="0.01"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fuel-odometer">
                {t("odometer")} ({distanceUnitLabel(distanceUnit)})
              </Label>
              <Input id="fuel-odometer" name="odometerKm" type="number" min={0} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fuel-station">{t("station")}</Label>
              <Input id="fuel-station" name="stationName" />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="fuel-note">{t("note")}</Label>
              <Textarea id="fuel-note" name="note" rows={2} />
            </div>
          </div>
          <Button type="submit" disabled={creating}>
            {creating ? t("saving") : t("save")}
          </Button>
        </ActionForm>
      ) : null}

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
                    {entry.vehicleName} · {new Date(entry.filledAt).toLocaleDateString()}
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
                    <ActionForm form={deleteForm} hideFailure>
                      <input type="hidden" name="entryId" value={entry.id} />
                      <Button type="submit" variant="ghost" className="h-8 px-2 text-xs">
                        {t("delete")}
                      </Button>
                    </ActionForm>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
