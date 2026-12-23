/** Far more than most cars cover between two entries, and less than an extra digit adds. */
const UNUSUAL_JUMP_KM = 5_000;

/**
 * Is a new reading unlikely enough to ask before saving? "low" only applies to
 * today's readings, a back-dated one is naturally below the current odometer.
 */
export function odometerJump(
  enteredKm: number | undefined,
  currentKm: number,
  isToday: boolean,
): "high" | "low" | null {
  if (enteredKm == null || currentKm <= 0) return null;
  if (enteredKm - currentKm > UNUSUAL_JUMP_KM) return "high";
  return isToday && enteredKm < currentKm ? "low" : null;
}
