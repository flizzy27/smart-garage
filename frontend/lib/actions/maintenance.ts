"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import type { Locale } from "@/lib/i18n/routing";
import {
  clearScheduleItemDefaults,
  createMaintenanceSchedule,
  deleteMaintenanceRecordEntry,
  deleteMaintenanceSchedule,
  logMaintenanceService,
  applyWarningSetup,
  saveScheduleItemDefaults,
  updateMaintenanceRecord,
  updateMaintenanceSchedule,
} from "@/lib/services/maintenance";
import {
  clearScheduleDefaultsSchema,
  createScheduleSchema,
  logMaintenanceSchema,
  saveScheduleDefaultsSchema,
  setupWarningSchema,
  updateMaintenanceRecordSchema,
  updateScheduleSchema,
  type SetupWarningInput,
} from "@/lib/validations/maintenance";
import { parseItemsJson } from "@/lib/validations/maintenance-items";
import { parseFormDistanceToKm } from "@/lib/regional/distance";
import { sanitizeDistanceUnit } from "@/lib/settings/sanitize";
import { actionErrorCode, type ActionErrorCode } from "@/lib/forms/action-error";

export type MaintenanceActionResult = {
  ok: boolean;
  error?: ActionErrorCode;
};

function revalidateMaintenancePaths(vehicleId?: string, scheduleId?: string) {
  revalidatePath("/");
  revalidatePath("/maintenance");
  revalidatePath("/reminders");
  revalidatePath("/history");
  revalidatePath("/expenses");
  revalidatePath("/costs");
  if (scheduleId) {
    revalidatePath(`/maintenance/${scheduleId}`);
  }
  if (vehicleId) {
    revalidatePath(`/vehicles/${vehicleId}`);
  }
}

export async function createScheduleAction(
  _prev: MaintenanceActionResult | null,
  formData: FormData,
): Promise<MaintenanceActionResult> {
  try {
    const distanceUnit = sanitizeDistanceUnit(formData.get("distanceUnit"));
    const parsed = createScheduleSchema.parse({
      vehicleId: formData.get("vehicleId"),
      templateId: formData.get("templateId") || undefined,
      customName: formData.get("customName") || undefined,
      category: formData.get("category") || undefined,
      intervalKm: parseFormDistanceToKm(formData.get("intervalKm"), distanceUnit),
      intervalMonths: formData.get("intervalMonths") || undefined,
      estimatedCostCents: formData.get("estimatedCostEuros") || undefined,
      currency: formData.get("currency") || undefined,
      notes: formData.get("notes") || undefined,
    });

    await createMaintenanceSchedule(parsed);
    revalidateMaintenancePaths(parsed.vehicleId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function updateScheduleAction(
  _prev: MaintenanceActionResult | null,
  formData: FormData,
): Promise<MaintenanceActionResult> {
  try {
    const distanceUnit = sanitizeDistanceUnit(formData.get("distanceUnit"));
    // An emptied field (or 0) removes the interval, a missing one leaves it alone.
    const intervalKm = formData.has("intervalKm")
      ? parseFormDistanceToKm(
          formData.get("intervalKm"),
          distanceUnit,
          formData.get("storedIntervalKm"),
        ) || null
      : undefined;
    const intervalMonths = formData.has("intervalMonths")
      ? Number(formData.get("intervalMonths")) || null
      : undefined;
    const parsed = updateScheduleSchema.parse({
      scheduleId: formData.get("scheduleId"),
      customName: formData.get("customName") || undefined,
      category: formData.get("category") || undefined,
      intervalKm,
      intervalMonths,
      estimatedCostCents: formData.get("estimatedCostEuros") || undefined,
      notes: formData.get("notes") || undefined,
      isActive: formData.get("isActive") === "true" ? true : undefined,
    });

    const schedule = await updateMaintenanceSchedule(parsed);
    void schedule;
    revalidateMaintenancePaths(
      formData.get("vehicleId")?.toString(),
      parsed.scheduleId,
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function logMaintenanceAction(
  _prev: MaintenanceActionResult | null,
  formData: FormData,
): Promise<MaintenanceActionResult> {
  try {
    const distanceUnit = sanitizeDistanceUnit(formData.get("distanceUnit"));
    const parsed = logMaintenanceSchema.parse({
      scheduleId: formData.get("scheduleId"),
      performedAt: formData.get("performedAt"),
      odometerKm: parseFormDistanceToKm(
        formData.get("odometerKm"),
        distanceUnit,
        formData.get("storedOdometerKm"),
      ),
      costCents: formData.get("costEuros") || undefined,
      currency: formData.get("currency") || undefined,
      vendorName: formData.get("vendorName") || undefined,
      note: formData.get("note") || undefined,
      saveAsDefault: formData.get("saveAsDefault") || undefined,
    });
    const items = parseItemsJson(formData.get("itemsJson"));

    await logMaintenanceService(parsed, items);
    revalidateMaintenancePaths(
      formData.get("vehicleId")?.toString(),
      parsed.scheduleId,
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function updateMaintenanceRecordAction(
  _prev: MaintenanceActionResult | null,
  formData: FormData,
): Promise<MaintenanceActionResult> {
  try {
    const distanceUnit = sanitizeDistanceUnit(formData.get("distanceUnit"));
    const parsed = updateMaintenanceRecordSchema.parse({
      recordId: formData.get("recordId"),
      performedAt: formData.get("performedAt"),
      // The dialog always sends both fields, so empty means removed.
      odometerKm:
        parseFormDistanceToKm(
          formData.get("odometerKm"),
          distanceUnit,
          formData.get("storedOdometerKm"),
        ) ?? null,
      costCents: formData.get("costEuros") || "0",
      vendorName: formData.get("vendorName") || undefined,
      note: formData.get("note") || undefined,
      saveAsDefault: formData.get("saveAsDefault") || undefined,
    });
    const items = parseItemsJson(formData.get("itemsJson"));

    await updateMaintenanceRecord(parsed, items);
    revalidateMaintenancePaths(
      formData.get("vehicleId")?.toString(),
      formData.get("scheduleId")?.toString(),
    );
    revalidatePath("/notes");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function deleteMaintenanceRecordAction(
  recordId: string,
  vehicleId?: string,
  scheduleId?: string,
): Promise<MaintenanceActionResult> {
  try {
    await deleteMaintenanceRecordEntry(recordId);
    revalidateMaintenancePaths(vehicleId, scheduleId);
    revalidatePath("/notes");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function saveScheduleDefaultsAction(
  _prev: MaintenanceActionResult | null,
  formData: FormData,
): Promise<MaintenanceActionResult> {
  try {
    const items = parseItemsJson(formData.get("itemsJson"));
    const parsed = saveScheduleDefaultsSchema.parse({
      scheduleId: formData.get("scheduleId"),
      items,
    });

    await saveScheduleItemDefaults(parsed);
    revalidateMaintenancePaths(undefined, parsed.scheduleId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function clearScheduleDefaultsAction(scheduleId: string) {
  try {
    const parsed = clearScheduleDefaultsSchema.parse({ scheduleId });
    await clearScheduleItemDefaults(parsed.scheduleId);
    revalidateMaintenancePaths(undefined, parsed.scheduleId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function deleteScheduleAction(scheduleId: string, vehicleId: string) {
  try {
    await deleteMaintenanceSchedule(scheduleId);
    revalidateMaintenancePaths(vehicleId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function getActionLocale(): Promise<Locale> {
  return (await getLocale()) as Locale;
}

export async function setupWarningAction(
  input: SetupWarningInput,
): Promise<MaintenanceActionResult> {
  try {
    const parsed = setupWarningSchema.parse(input);
    await applyWarningSetup(parsed);
    revalidateMaintenancePaths(parsed.vehicleId, parsed.scheduleId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}
