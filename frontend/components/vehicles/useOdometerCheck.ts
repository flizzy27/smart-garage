"use client";

import { useLocale, useTranslations } from "next-intl";
import { todayIsoDate } from "@/lib/regional/date";
import { formatDistance, parseFormDistanceToKm } from "@/lib/regional/distance";
import { odometerJump } from "@/lib/vehicles/odometer-jump";
import { useUserSettings } from "@/providers/UserSettingsProvider";

/**
 * For `<ActionForm confirm>`: asks before saving a reading that looks mistyped.
 * It only asks. The value may be right, for example after a long break. While
 * `editing`, a lower value is normal: the current odometer may be the very typo.
 */
export function useOdometerCheck(
  currentKm: (vehicleId: string) => number | null | undefined,
  fields: { odometer?: string; date?: string; editing?: boolean } = {},
) {
  const t = useTranslations("odometerCheck");
  const locale = useLocale();
  const { settings } = useUserSettings();

  return (formData: FormData): string | null => {
    const { distanceUnit, timezone } = settings;
    const enteredKm = parseFormDistanceToKm(
      formData.get(fields.odometer ?? "odometerKm"),
      distanceUnit,
      formData.get("storedOdometerKm"),
    );
    const known = currentKm(String(formData.get("vehicleId"))) ?? 0;
    const isToday =
      !fields.editing &&
      (!fields.date || String(formData.get(fields.date)) >= todayIsoDate(timezone));
    const jump = odometerJump(enteredKm, known, isToday);
    if (!jump || enteredKm == null) return null;
    return t(jump, {
      entered: formatDistance(enteredKm, locale, distanceUnit),
      current: formatDistance(known, locale, distanceUnit),
    });
  };
}
