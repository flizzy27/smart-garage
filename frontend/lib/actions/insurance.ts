"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUserId } from "@/lib/auth/current-user";
import {
  createInsurancePolicy,
  deleteInsurancePolicy,
  updateInsurancePolicy,
} from "@/lib/repositories/insurance";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import type { InsuranceCoverageType } from "@prisma/client";

export async function saveInsuranceAction(
  vehicleId: string,
  _prev: { ok: boolean; error?: string } | null,
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const userId = await getCurrentUserId();
    const provider = String(formData.get("provider") ?? "").trim();
    if (!provider) return { ok: false, error: "providerRequired" };

    const premiumEuros = Number(formData.get("premiumEuros"));
    if (Number.isNaN(premiumEuros) || premiumEuros < 0) {
      return { ok: false, error: "premiumInvalid" };
    }

    const startDate = new Date(String(formData.get("startDate")));
    const endDate = new Date(String(formData.get("endDate")));
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      return { ok: false, error: "dateInvalid" };
    }
    if (endDate < startDate) return { ok: false, error: "endBeforeStart" };

    const reminderWeeksBefore = Number(formData.get("reminderWeeksBefore") || 8);
    if (!Number.isInteger(reminderWeeksBefore) || reminderWeeksBefore < 1 || reminderWeeksBefore > 52) {
      return { ok: false, error: "reminderWeeksInvalid" };
    }

    const coverageRaw = String(formData.get("coverageType") ?? "LIABILITY");
    const coverageType = coverageRaw as InsuranceCoverageType;
    const policyId = String(formData.get("policyId") ?? "");

    const payload = {
      provider,
      policyNumber: String(formData.get("policyNumber") ?? "") || null,
      premiumCents: BigInt(Math.round(premiumEuros * 100)),
      sfClass: String(formData.get("sfClass") ?? "") || null,
      coverageType,
      startDate,
      endDate,
      autoRenew: formData.get("autoRenew") === "on",
      reminderWeeksBefore,
      notes: String(formData.get("notes") ?? "") || null,
    };

    const result = policyId
      ? await updateInsurancePolicy(policyId, userId, payload)
      : await createInsurancePolicy(vehicleId, userId, {
          ...payload,
          currency: (await findPreferencesForUser(userId)).currency,
        });

    if (!result) return { ok: false, error: "notAllowed" };

    revalidatePath(`/vehicles/${vehicleId}`);
    revalidatePath("/costs");
    return { ok: true };
  } catch {
    return { ok: false, error: "unknown" };
  }
}

export async function deleteInsuranceFormAction(formData: FormData) {
  const policyId = String(formData.get("policyId") ?? "");
  const vehicleId = String(formData.get("vehicleId") ?? "");
  const userId = await getCurrentUserId();
  await deleteInsurancePolicy(policyId, userId);
  revalidatePath(`/vehicles/${vehicleId}`);
  revalidatePath("/costs");
}
