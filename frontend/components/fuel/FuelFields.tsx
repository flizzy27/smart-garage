"use client";

import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { todayIsoDate } from "@/lib/regional/date";
import { distanceUnitLabel, formDistanceValue } from "@/lib/regional/distance";
import { formVolumeValue, volumeUnitLabel } from "@/lib/regional/volume";
import { useUserSettings } from "@/providers/UserSettingsProvider";
import type { SerializedFuelEntry } from "@/lib/repositories/fuel";

export type FuelVehicleOption = { id: string; label: string; currentKm: number };

/** "Filled to the top" and "previous one missing", which consumption depends on. */
export function FillKindFields({
  idPrefix,
  entry,
}: {
  idPrefix: string;
  entry?: SerializedFuelEntry;
}) {
  const t = useTranslations("fuel");
  const options = [
    ["isFullTank", entry?.isFullTank ?? true],
    ["missedPrevious", entry?.missedPrevious ?? false],
  ] as const;

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs text-muted-foreground">{t("fillKindHint")}</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {options.map(([name, checked]) => (
          <label
            key={name}
            htmlFor={`${idPrefix}-${name}`}
            className="flex min-h-[24px] items-center gap-2 text-sm text-foreground"
          >
            <input
              id={`${idPrefix}-${name}`}
              name={name}
              type="checkbox"
              defaultChecked={checked}
              className="h-4 w-4 rounded border-border accent-[var(--accent)]"
            />
            {t(name)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The fields of a fill-up, empty for a new one or filled with `entry`. */
export function FuelFields({
  idPrefix,
  vehicles,
  defaultVehicleId,
  entry,
}: {
  idPrefix: string;
  vehicles: FuelVehicleOption[];
  defaultVehicleId?: string;
  entry?: SerializedFuelEntry;
}) {
  const t = useTranslations("fuel");
  const { settings } = useUserSettings();
  const { distanceUnit, volumeUnit } = settings;
  // An existing amount stays in the currency it was paid in.
  const currency = entry?.currency ?? settings.currency;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="currency" value={currency} />
      <input type="hidden" name="distanceUnit" value={distanceUnit} />
      <input type="hidden" name="volumeUnit" value={volumeUnit} />
      <input type="hidden" name="storedOdometerKm" value={entry?.odometerKm ?? ""} />
      <input type="hidden" name="storedLiters" value={entry?.liters ?? ""} />
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-vehicle`} required>
          {t("vehicle")}
        </Label>
        <Select
          id={`${idPrefix}-vehicle`}
          name="vehicleId"
          required
          defaultValue={entry?.vehicleId ?? defaultVehicleId ?? vehicles[0]?.id ?? ""}
        >
          {vehicles.map((vehicle) => (
            <option key={vehicle.id} value={vehicle.id}>
              {vehicle.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-date`} required>
          {t("date")}
        </Label>
        <Input
          id={`${idPrefix}-date`}
          name="filledAt"
          type="date"
          required
          defaultValue={entry?.filledAt.slice(0, 10) ?? todayIsoDate(settings.timezone)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-liters`}>
          {t("volume", { unit: volumeUnitLabel(volumeUnit) })}
        </Label>
        <Input
          id={`${idPrefix}-liters`}
          name="liters"
          type="number"
          min={0}
          step="0.001"
          defaultValue={formVolumeValue(entry?.liters, volumeUnit)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-amount`} required>
          {t("amount")} ({currency})
        </Label>
        <Input
          id={`${idPrefix}-amount`}
          name="amountEuros"
          type="number"
          min={0}
          step="0.01"
          required
          defaultValue={entry ? (entry.totalCostCents / 100).toFixed(2) : undefined}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-odometer`}>
          {t("odometer")} ({distanceUnitLabel(distanceUnit)})
        </Label>
        <Input
          id={`${idPrefix}-odometer`}
          name="odometerKm"
          type="number"
          min={0}
          defaultValue={formDistanceValue(entry?.odometerKm, distanceUnit)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-station`}>{t("station")}</Label>
        <Input
          id={`${idPrefix}-station`}
          name="stationName"
          defaultValue={entry?.stationName ?? undefined}
        />
      </div>
      <div className="sm:col-span-2">
        <FillKindFields idPrefix={idPrefix} entry={entry} />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-note`}>{t("note")}</Label>
        <Textarea
          id={`${idPrefix}-note`}
          name="note"
          rows={2}
          defaultValue={entry?.note ?? undefined}
        />
      </div>
    </div>
  );
}
