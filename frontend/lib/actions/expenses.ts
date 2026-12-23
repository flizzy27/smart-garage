"use server";

import { revalidatePath } from "next/cache";
import { createExpense, deleteExpense } from "@/lib/services/expenses";
import { parseFormDistanceToKm } from "@/lib/regional/distance";
import { sanitizeDistanceUnit } from "@/lib/settings/sanitize";
import { createExpenseSchema } from "@/lib/validations/expense";
import { actionErrorCode, type ActionErrorCode } from "@/lib/forms/action-error";

export type ExpenseActionResult = {
  ok: boolean;
  error?: ActionErrorCode;
};

export async function createExpenseAction(
  _prev: ExpenseActionResult | null,
  formData: FormData,
): Promise<ExpenseActionResult> {
  try {
    const distanceUnit = sanitizeDistanceUnit(formData.get("distanceUnit"));
    const parsed = createExpenseSchema.parse({
      vehicleId: formData.get("vehicleId"),
      category: formData.get("category"),
      occurredAt: formData.get("occurredAt"),
      amountCents: formData.get("amountEuros") || undefined,
      currency: formData.get("currency") || undefined,
      odometerKm: parseFormDistanceToKm(formData.get("odometerKm"), distanceUnit),
      description: formData.get("description") || undefined,
    });

    await createExpense(parsed);
    revalidatePath("/expenses");
    revalidatePath("/");
    revalidatePath(`/vehicles/${parsed.vehicleId}`);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function deleteExpenseAction(
  _prev: ExpenseActionResult | null,
  formData: FormData,
): Promise<ExpenseActionResult> {
  try {
    const expenseId = String(formData.get("expenseId") ?? "");
    await deleteExpense(expenseId);
    revalidatePath("/expenses");
    revalidatePath("/");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}
