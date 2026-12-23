import type { DistanceUnit } from "@/lib/settings/types";

export const KM_PER_MILE = 1.609344;

export function distanceUnitLabel(unit: DistanceUnit): string {
  return unit === "mi" ? "mi" : "km";
}

export function kmToPreferred(km: number, unit: DistanceUnit): number {
  return unit === "mi" ? km / KM_PER_MILE : km;
}

export function preferredToKm(value: number, unit: DistanceUnit): number {
  return unit === "mi" ? value * KM_PER_MILE : value;
}

export function roundDistanceForStorage(value: number, unit: DistanceUnit): number {
  return Math.max(0, Math.round(preferredToKm(value, unit)));
}

/**
 * A *rate* per distance (mileage reimbursement, cost per km) scales the other
 * way round from a distance: 0.30 €/km is 0.48 €/mi, not 0.19.
 */
export function ratePerDistanceToPerKm(rate: number, unit: DistanceUnit): number {
  return unit === "mi" ? rate / KM_PER_MILE : rate;
}

export function ratePerKmToPerDistance(rate: number, unit: DistanceUnit): number {
  return unit === "mi" ? rate * KM_PER_MILE : rate;
}

export function formatDistanceValue(
  km: number,
  locale: string,
  unit: DistanceUnit = "km",
): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
  }).format(Math.round(kmToPreferred(km, unit)));
}

export function formatDistance(
  km: number,
  locale: string,
  unit: DistanceUnit = "km",
): string {
  return `${formatDistanceValue(km, locale, unit)} ${distanceUnitLabel(unit)}`;
}

export function formDistanceValue(km: number | null | undefined, unit: DistanceUnit) {
  if (km == null) return "";
  return Math.round(kmToPreferred(km, unit));
}

/**
 * Pass the km the field was filled with as `storedKm`: miles are shown rounded,
 * so an unchanged value must give back exactly the stored distance.
 */
export function parseFormDistanceToKm(
  value: FormDataEntryValue | null,
  unit: DistanceUnit,
  storedKm: FormDataEntryValue | null = null,
): number | undefined {
  if (value == null || value === "") return undefined;
  if (storedKm && String(formDistanceValue(Number(storedKm), unit)) === value) {
    return Number(storedKm);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  // Not clamped: a negative entry has to reach the validation.
  return Math.round(preferredToKm(parsed, unit));
}
