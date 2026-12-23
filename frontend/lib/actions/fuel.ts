"use server";

import { revalidatePath } from "next/cache";
import { createFuelEntry, deleteFuelEntry, updateFuelEntry } from "@/lib/services/fuel";
import { parseFormDistanceToKm } from "@/lib/regional/distance";
import { formVolumeValue, parseFormVolumeToLiters } from "@/lib/regional/volume";
import { sanitizeDistanceUnit, sanitizeVolumeUnit } from "@/lib/settings/sanitize";
import { createFuelEntrySchema } from "@/lib/validations/fuel";
import { actionErrorCode, type ActionErrorCode } from "@/lib/forms/action-error";

export type FuelActionResult = {
  ok: boolean;
  error?: ActionErrorCode;
};

function parseFuelForm(formData: FormData) {
  const distanceUnit = sanitizeDistanceUnit(formData.get("distanceUnit"));
  // The form field is named `liters` for backwards compatibility, but it
  // carries the value in the user's chosen volume unit — convert before it
  // ever reaches the database, which always stores litres.
  const volumeUnit = sanitizeVolumeUnit(formData.get("volumeUnit"));
  const volume = formData.get("liters");
  const storedLiters = formData.get("storedLiters");
  const unchanged =
    storedLiters && volume === String(formVolumeValue(Number(storedLiters), volumeUnit));
  return createFuelEntrySchema.parse({
    vehicleId: formData.get("vehicleId"),
    filledAt: formData.get("filledAt"),
    odometerKm: parseFormDistanceToKm(
      formData.get("odometerKm"),
      distanceUnit,
      formData.get("storedOdometerKm"),
    ),
    liters: unchanged ? Number(storedLiters) : parseFormVolumeToLiters(volume, volumeUnit),
    totalCostCents: formData.get("amountEuros") || undefined,
    currency: formData.get("currency") || undefined,
    stationName: formData.get("stationName") || undefined,
    note: formData.get("note") || undefined,
    isFullTank: formData.get("isFullTank") === "on",
    missedPrevious: formData.get("missedPrevious") === "on",
  });
}

function revalidateFuelViews() {
  revalidatePath("/", "layout");
}

export async function createFuelEntryAction(
  _prev: FuelActionResult | null,
  formData: FormData,
): Promise<FuelActionResult> {
  try {
    await createFuelEntry(parseFuelForm(formData));
    revalidateFuelViews();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function updateFuelEntryAction(
  _prev: FuelActionResult | null,
  formData: FormData,
): Promise<FuelActionResult> {
  try {
    await updateFuelEntry(String(formData.get("entryId") ?? ""), parseFuelForm(formData));
    revalidateFuelViews();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function deleteFuelEntryAction(
  _prev: FuelActionResult | null,
  formData: FormData,
): Promise<FuelActionResult> {
  try {
    const entryId = String(formData.get("entryId") ?? "");
    await deleteFuelEntry(entryId);
    revalidateFuelViews();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}
