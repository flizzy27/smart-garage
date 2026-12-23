"use server";

import { revalidatePath } from "next/cache";
import { createExpense, deleteExpense, updateExpense } from "@/lib/services/expenses";
import { createExpenseSchema } from "@/lib/validations/expense";
import { actionErrorCode, type ActionErrorCode } from "@/lib/forms/action-error";

export type ExpenseActionResult = {
  ok: boolean;
  error?: ActionErrorCode;
};

function parseExpenseForm(formData: FormData) {
  return createExpenseSchema.parse({
    vehicleId: formData.get("vehicleId"),
    category: formData.get("category"),
    occurredAt: formData.get("occurredAt"),
    amountCents: formData.get("amountEuros") || undefined,
    currency: formData.get("currency") || undefined,
    description: formData.get("description") || undefined,
  });
}

export async function createExpenseAction(
  _prev: ExpenseActionResult | null,
  formData: FormData,
): Promise<ExpenseActionResult> {
  try {
    await createExpense(parseExpenseForm(formData));
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}

export async function updateExpenseAction(
  _prev: ExpenseActionResult | null,
  formData: FormData,
): Promise<ExpenseActionResult> {
  try {
    await updateExpense(String(formData.get("expenseId") ?? ""), parseExpenseForm(formData));
    revalidatePath("/", "layout");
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
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: actionErrorCode(error) };
  }
}
