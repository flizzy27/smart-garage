"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmButton, formDataOf } from "@/components/ui/ConfirmButton";
import { Modal } from "@/components/ui/Modal";
import { Link } from "@/lib/i18n/navigation";
import { formatCalendarDate, todayIsoDate } from "@/lib/regional/date";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import {
  createExpenseAction,
  deleteExpenseAction,
  updateExpenseAction,
  type ExpenseActionResult,
} from "@/lib/actions/expenses";
import { formatEuros } from "@/lib/money";
import { useUserSettings } from "@/providers/UserSettingsProvider";
import type { SerializedExpense } from "@/lib/repositories/expenses";
import type { VehicleOption } from "@/lib/repositories/vehicles";

const CATEGORIES = [
  "MAINTENANCE",
  "FUEL",
  "INSURANCE",
  "TAX",
  "REGISTRATION",
  "REPAIR",
  "ACCESSORY",
  "OTHER",
] as const;

type Props = {
  expenses: SerializedExpense[];
  vehicles: VehicleOption[];
  defaultVehicleId?: string;
};

export function ExpensesLibrary({
  expenses,
  vehicles,
  defaultVehicleId,
}: Props) {
  const t = useTranslations("expenses");
  const tErrors = useTranslations("actionErrors");
  const locale = useLocale();
  const [editing, setEditing] = useState<SerializedExpense | null>(null);
  const [createState, createForm, creating] = useFormAction<ExpenseActionResult>(createExpenseAction, null);

  const editable = vehicles.filter((vehicle) => vehicle.canEdit);
  const canEdit = (vehicleId: string) => editable.some((vehicle) => vehicle.id === vehicleId);

  return (
    <div className="space-y-6">
      {editable.length > 0 ? (
        <ActionForm
          form={createForm}
          className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm"
        >
          <div>
            <h2 className="text-sm font-semibold text-foreground">{t("addTitle")}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("addHint")}</p>
          </div>

          {createState?.error ? <Alert variant="error">{tErrors(createState.error)}</Alert> : null}
          {createState?.ok ? <Alert variant="success">{t("added")}</Alert> : null}

          <ExpenseFields idPrefix="exp" vehicles={editable} defaultVehicleId={defaultVehicleId} />
          <Button type="submit" disabled={creating}>
            {creating ? t("saving") : t("save")}
          </Button>
        </ActionForm>
      ) : null}


      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("listTitle")}</h2>
        {expenses.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {expenses.map((expense) => (
              <li
                key={expense.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {expense.description || t(`categories.${expense.category}`)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {expense.vehicleName} ·{" "}
                    {formatCalendarDate(expense.occurredAt, locale)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold tabular-nums text-foreground">
                    {formatEuros(expense.amountCents, locale, expense.currency)}
                  </span>
                  {!canEdit(expense.vehicleId) ? null : expense.maintenanceRecordId ? (
                    <Link href="/history" className="text-xs text-accent hover:underline">
                      {t("fromService")}
                    </Link>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-8 px-2 text-xs"
                      onClick={() => setEditing(expense)}
                    >
                      {t("edit")}
                    </Button>
                  )}
                  {canEdit(expense.vehicleId) ? (
                    <ConfirmButton
                      label={t("delete")}
                      className="h-8 px-2 text-xs"
                      subject={[
                        expense.description || t(`categories.${expense.category}`),
                        formatCalendarDate(expense.occurredAt, locale),
                        formatEuros(expense.amountCents, locale, expense.currency),
                      ].join(" · ")}
                      action={() => deleteExpenseAction(null, formDataOf({ expenseId: expense.id }))}
                    />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {editing ? (
        <EditExpenseDialog
          key={editing.id}
          expense={editing}
          vehicles={editable}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

/** The fields of an expense, empty for a new one or filled with `expense`. */
function ExpenseFields({
  idPrefix,
  vehicles,
  defaultVehicleId,
  expense,
}: {
  idPrefix: string;
  vehicles: VehicleOption[];
  defaultVehicleId?: string;
  expense?: SerializedExpense;
}) {
  const t = useTranslations("expenses");
  const { settings } = useUserSettings();
  // An existing amount stays in the currency it was paid in.
  const currency = expense?.currency ?? settings.currency;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="currency" value={currency} />
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-vehicle`} required>
          {t("vehicle")}
        </Label>
        <Select
          id={`${idPrefix}-vehicle`}
          name="vehicleId"
          required
          defaultValue={expense?.vehicleId ?? defaultVehicleId ?? vehicles[0]?.id ?? ""}
        >
          {vehicles.map((vehicle) => (
            <option key={vehicle.id} value={vehicle.id}>
              {vehicle.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-category`} required>
          {t("category")}
        </Label>
        <Select id={`${idPrefix}-category`} name="category" defaultValue={expense?.category ?? "OTHER"}>
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {t(`categories.${cat}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-date`} required>
          {t("date")}
        </Label>
        <Input
          id={`${idPrefix}-date`}
          name="occurredAt"
          type="date"
          required
          defaultValue={expense?.occurredAt.slice(0, 10) ?? todayIsoDate(settings.timezone)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-amount`} required>
          {t("amount")} ({currency})
        </Label>
        <Input
          id={`${idPrefix}-amount`}
          name="amountEuros"
          type="number"
          min={0}
          step="0.01"
          required
          defaultValue={expense ? (expense.amountCents / 100).toFixed(2) : undefined}
        />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-desc`}>{t("description")}</Label>
        <Textarea id={`${idPrefix}-desc`} name="description" rows={2} defaultValue={expense?.description ?? undefined} />
      </div>
    </div>
  );
}

function EditExpenseDialog({
  expense,
  vehicles,
  onClose,
}: {
  expense: SerializedExpense;
  vehicles: VehicleOption[];
  onClose: () => void;
}) {
  const t = useTranslations("expenses");
  const tErrors = useTranslations("actionErrors");
  const [state, form, pending] = useFormAction<ExpenseActionResult>(async (prev, formData) => {
    const result = await updateExpenseAction(prev, formData);
    if (result.ok) onClose();
    return result;
  }, null);

  return (
    <Modal open onClose={onClose} title={t("editTitle")}>
      <ActionForm form={form} className="space-y-4">
        {state?.error ? <Alert variant="error">{tErrors(state.error)}</Alert> : null}
        <input type="hidden" name="expenseId" value={expense.id} />
        <ExpenseFields idPrefix="exp-edit" vehicles={vehicles} expense={expense} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? t("saving") : t("save")}
          </Button>
        </div>
      </ActionForm>
    </Modal>
  );
}
