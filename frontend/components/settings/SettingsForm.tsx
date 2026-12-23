"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/lib/i18n/routing";
import { useUserSettings } from "@/providers/UserSettingsProvider";
import type {
  CurrencyCode,
  DistanceUnit,
  HideableVehicleField,
  ThemeMode,
  VolumeUnit,
} from "@/lib/settings/types";
import {
  distanceUnitLabel,
  formDistanceValue,
  roundDistanceForStorage,
} from "@/lib/regional/distance";
import {
  CURRENCY_OPTIONS,
  DISTANCE_UNIT_OPTIONS,
  HIDEABLE_VEHICLE_FIELDS,
  MAINTENANCE_DUE_SOON_DAYS_OPTIONS,
  MAINTENANCE_DUE_SOON_KM_OPTIONS,
  TIMEZONE_OPTIONS,
  VOLUME_UNIT_OPTIONS,
  clampMaintenanceDueSoonDays,
  clampMaintenanceDueSoonKm,
} from "@/lib/settings/types";

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 sm:max-w-xs"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function AppearanceSettings() {
  const t = useTranslations("pages.settings.theme");
  const { settings, setTheme } = useUserSettings();

  const themeOptions: { value: ThemeMode; label: string }[] = [
    { value: "light", label: t("light") },
    { value: "dark", label: t("dark") },
    { value: "system", label: t("system") },
  ];

  return (
    <SelectField
      id="theme"
      label={t("label")}
      value={settings.theme}
      onChange={(v) => setTheme(v as ThemeMode)}
      options={themeOptions}
    />
  );
}

export function QuickFuelSettings() {
  const t = useTranslations("pages.settings.quickFuel");
  const { settings, setQuickFuelEnabled } = useUserSettings();

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="sm:max-w-sm">
        <p className="text-sm font-medium text-foreground">{t("label")}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("hint")}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={settings.quickFuelEnabled}
        aria-label={t("label")}
        onClick={() => setQuickFuelEnabled(!settings.quickFuelEnabled)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
          settings.quickFuelEnabled ? "bg-accent" : "bg-border"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            settings.quickFuelEnabled ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

export function LanguageSettings() {
  const t = useTranslations("pages.settings.language");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { setLocale } = useUserSettings();

  const languageOptions = [
    { value: "en", label: "English" },
    { value: "de", label: "Deutsch" },
  ];

  return (
    <SelectField
      id="language"
      label={t("label")}
      value={locale}
      onChange={(nextLocale) => {
        setLocale(nextLocale as Locale);
        router.replace(pathname, { locale: nextLocale as Locale });
      }}
      options={languageOptions}
    />
  );
}

export function RegionalSettings() {
  const t = useTranslations("pages.settings.regional");
  const { settings, setTimezone, setCurrency, setDistanceUnit, setVolumeUnit } =
    useUserSettings();

  return (
    <div className="space-y-4">
      <SelectField
        id="timezone"
        label={t("timezone")}
        value={settings.timezone}
        onChange={setTimezone}
        options={TIMEZONE_OPTIONS.map((tz) => ({ value: tz, label: tz.replace(/_/g, " ") }))}
      />
      <SelectField
        id="currency"
        label={t("currency")}
        value={settings.currency}
        onChange={(value) => setCurrency(value as CurrencyCode)}
        options={CURRENCY_OPTIONS.map((code) => ({ value: code, label: code }))}
      />
      <SelectField
        id="distanceUnit"
        label={t("distanceUnit")}
        value={settings.distanceUnit}
        onChange={(value) => setDistanceUnit(value as DistanceUnit)}
        options={DISTANCE_UNIT_OPTIONS.map((unit) => ({
          value: unit,
          label: t(`distanceUnits.${unit}`),
        }))}
      />
      <SelectField
        id="volumeUnit"
        label={t("volumeUnit")}
        value={settings.volumeUnit}
        onChange={(value) => setVolumeUnit(value as VolumeUnit)}
        options={VOLUME_UNIT_OPTIONS.map((unit) => ({
          value: unit,
          label: t(`volumeUnits.${unit}`),
        }))}
      />
      <p className="text-xs text-muted-foreground">{t("unitsHint")}</p>
    </div>
  );
}

/**
 * Issue #8 — let users switch off fields that don't apply to them (HSN/TSN are
 * German type-approval numbers, for example). Hiding never deletes data.
 */
export function VehicleFieldSettings() {
  const t = useTranslations("pages.settings.vehicleFields");
  const tFields = useTranslations("vehicles.form");
  const { settings, setHiddenVehicleFields } = useUserSettings();
  const hidden = settings.hiddenVehicleFields;

  const toggle = (field: HideableVehicleField) => {
    setHiddenVehicleFields(
      hidden.includes(field)
        ? hidden.filter((entry) => entry !== field)
        : [...hidden, field],
    );
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {HIDEABLE_VEHICLE_FIELDS.map((field) => {
          const visible = !hidden.includes(field);
          return (
            <li key={field}>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-sm">
                <span className="text-foreground">{tFields(field)}</span>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--accent)]"
                  checked={visible}
                  onChange={() => toggle(field)}
                  aria-label={t("toggleLabel", { field: tFields(field) })}
                />
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ThresholdField({
  id,
  label,
  hint,
  value,
  unit,
  options,
  min,
  max,
  step,
  clamp,
  onCommit,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  unit: string;
  options: readonly number[];
  min: number;
  max: number;
  step: number;
  clamp: (value: number) => number;
  onCommit: (value: number) => void;
}) {
  // Draft is seeded from the committed value. The parent remounts this field
  // (via key) whenever the value changes externally, so no effect sync is needed.
  const [draft, setDraft] = useState(String(value));

  const commit = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const next = clamp(Number.isNaN(parsed) ? value : parsed);
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div className="sm:max-w-sm">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="flex items-center gap-2">
        <div className="relative">
          <input
            id={id}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={step}
            list={`${id}-presets`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit((e.target as HTMLInputElement).value);
              }
            }}
            // Wide enough for the largest allowed value; native number spinners
            // are hidden so they never eat space or overlap the value, and the
            // unit label sits in the reserved right padding (never on the digits).
            className="w-36 rounded-lg border border-border bg-card py-2 pl-3 pr-14 text-sm text-foreground shadow-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
            {unit}
          </span>
        </div>
        <datalist id={`${id}-presets`}>
          {options.map((opt) => (
            <option key={opt} value={opt} />
          ))}
        </datalist>
      </div>
    </div>
  );
}

export function MaintenanceReminderSettings() {
  const t = useTranslations("pages.settings.maintenance");
  const { settings, setMaintenanceDueSoonKm, setMaintenanceDueSoonDays } =
    useUserSettings();
  const distanceUnit = settings.distanceUnit;
  const distanceUnitText = distanceUnitLabel(distanceUnit);

  return (
    <div className="space-y-5">
      <ThresholdField
        key={`km-${settings.maintenanceDueSoonKm}-${distanceUnit}`}
        id="maintenanceDueSoonKm"
        label={t("dueSoonKm")}
        hint={t("dueSoonKmHint")}
        value={formDistanceValue(settings.maintenanceDueSoonKm, distanceUnit) || 0}
        unit={distanceUnitText}
        options={MAINTENANCE_DUE_SOON_KM_OPTIONS.map((km) =>
          Number(formDistanceValue(km, distanceUnit) || 0),
        )}
        min={0}
        max={formDistanceValue(50000, distanceUnit) || 50000}
        step={distanceUnit === "mi" ? 25 : 50}
        clamp={(value) =>
          formDistanceValue(
            clampMaintenanceDueSoonKm(roundDistanceForStorage(value, distanceUnit)),
            distanceUnit,
          ) || 0
        }
        onCommit={(value) =>
          setMaintenanceDueSoonKm(roundDistanceForStorage(value, distanceUnit))
        }
      />
      <ThresholdField
        key={`days-${settings.maintenanceDueSoonDays}`}
        id="maintenanceDueSoonDays"
        label={t("dueSoonDays")}
        hint={t("dueSoonDaysHint")}
        value={settings.maintenanceDueSoonDays}
        unit={t("unitDays")}
        options={MAINTENANCE_DUE_SOON_DAYS_OPTIONS}
        min={0}
        max={365}
        step={1}
        clamp={clampMaintenanceDueSoonDays}
        onCommit={setMaintenanceDueSoonDays}
      />
    </div>
  );
}

export function FutureSettingsPlaceholder() {
  const t = useTranslations("pages.settings.future");
  const tCommon = useTranslations("common");

  const rows = [t("accentColor")];

  return (
    <ul className="space-y-3">
      {rows.map((label) => (
        <li
          key={label}
          className="flex items-center justify-between rounded-lg border border-dashed border-border px-4 py-3 text-sm"
        >
          <span className="text-muted-foreground">{label}</span>
          <span className="text-xs font-medium text-muted-foreground">
            {tCommon("comingSoon")}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function CatalogDataAttribution() {
  const t = useTranslations("pages.settings.catalog");

  return (
    <p className="text-sm text-muted-foreground">
      {t("notice")}{" "}
      <a
        href="https://cardata.wiki/"
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-accent underline-offset-2 hover:underline"
      >
        cardata.wiki
      </a>{" "}
      ({t("license")}).
    </p>
  );
}
