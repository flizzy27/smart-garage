import { getCurrentUserId } from "@/lib/auth/current-user";
import {
  createExpenseRecord,
  deleteExpenseRecord,
  findExpenseForOwner,
  listExpensesForOwner,
  serializeExpense,
  updateExpenseRecord,
  type SerializedExpense,
} from "@/lib/repositories/expenses";
import { findEditableVehicle } from "@/lib/vehicles/access";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { notifyExpenseAdded } from "@/lib/services/notifications";
import type { CreateExpenseInput } from "@/lib/validations/expense";

export async function getExpensesPageData(
  vehicleId?: string,
): Promise<{ expenses: SerializedExpense[] }> {
  const ownerUserId = await getCurrentUserId();
  const rows = await listExpensesForOwner(ownerUserId, vehicleId);
  return { expenses: rows.map(serializeExpense) };
}

export async function createExpense(input: CreateExpenseInput) {
  const ownerUserId = await getCurrentUserId();
  const vehicle = await findEditableVehicle(ownerUserId, input.vehicleId);
  if (!vehicle) throw new Error("VEHICLE_NOT_FOUND");
  const preferences = await findPreferencesForUser(ownerUserId);

  const expense = await createExpenseRecord({
    vehicleId: input.vehicleId,
    category: input.category,
    occurredAt: new Date(input.occurredAt),
    amountCents: BigInt(input.amountCents ?? 0),
    currency: input.currency ?? preferences.currency,
    odometerKm: input.odometerKm,
    maintenanceRecordId: input.maintenanceRecordId,
    description: input.description,
    createdByUserId: ownerUserId,
  });

  void notifyExpenseAdded(ownerUserId, expense);

  return expense.id;
}

export async function updateExpense(expenseId: string, input: CreateExpenseInput) {
  const ownerUserId = await getCurrentUserId();
  const expense = await findExpenseForOwner(expenseId, ownerUserId);
  if (!expense) throw new Error("EXPENSE_NOT_FOUND");
  // The service is where these costs come from, and it would overwrite them.
  if (expense.maintenanceRecordId) throw new Error("EXPENSE_FROM_SERVICE");
  if (!(await findEditableVehicle(ownerUserId, input.vehicleId))) {
    throw new Error("VEHICLE_NOT_FOUND");
  }

  await updateExpenseRecord(expenseId, {
    vehicleId: input.vehicleId,
    category: input.category,
    occurredAt: new Date(input.occurredAt),
    amountCents: BigInt(input.amountCents ?? 0),
    description: input.description,
  });
}

export async function deleteExpense(expenseId: string) {
  const ownerUserId = await getCurrentUserId();
  const deleted = await deleteExpenseRecord(expenseId, ownerUserId);
  if (!deleted) throw new Error("EXPENSE_NOT_FOUND");
}

export async function createExpenseFromMaintenance(input: {
  vehicleId: string;
  occurredAt: Date;
  amountCents: number;
  currency: string;
  odometerKm?: number | null;
  maintenanceRecordId: string;
  description?: string | null;
}) {
  const ownerUserId = await getCurrentUserId();
  if (input.amountCents <= 0) return null;

  const expense = await createExpenseRecord({
    vehicleId: input.vehicleId,
    category: "MAINTENANCE",
    occurredAt: input.occurredAt,
    amountCents: BigInt(input.amountCents),
    currency: input.currency,
    odometerKm: input.odometerKm,
    maintenanceRecordId: input.maintenanceRecordId,
    description: input.description,
    createdByUserId: ownerUserId,
  });

  void notifyExpenseAdded(ownerUserId, expense);
  return expense.id;
}

export { findExpenseForOwner };
