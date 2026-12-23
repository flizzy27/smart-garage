"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Modal } from "@/components/ui/Modal";
import {
  MaintenanceItemsEditor,
  itemsFromSerialized,
  type EditableMaintenanceItem,
} from "@/components/maintenance/MaintenanceItemsEditor";
import { MarkdownEditor } from "@/components/notes/MarkdownEditor";
import {
  updateMaintenanceRecordAction,
  type MaintenanceActionResult,
} from "@/lib/actions/maintenance";
import { suggestedCategoriesForTemplateSlug } from "@/lib/maintenance/item-categories";
import {
  distanceUnitLabel,
  formDistanceValue,
} from "@/lib/regional/distance";
import { useOdometerCheck } from "@/components/vehicles/useOdometerCheck";
import { useUserSettings } from "@/providers/UserSettingsProvider";
import type { SerializedMaintenanceRecord } from "@/lib/repositories/maintenance-records";

type EditMaintenanceRecordDialogProps = {
  record: SerializedMaintenanceRecord;
  open: boolean;
  onClose: () => void;
};

export function EditMaintenanceRecordDialog({
  record,
  open,
  onClose,
}: EditMaintenanceRecordDialogProps) {
  const t = useTranslations("maintenance");
  const tErrors = useTranslations("actionErrors");
  const { settings } = useUserSettings();
  const distanceUnit = settings.distanceUnit;
  const router = useRouter();
  const checkOdometer = useOdometerCheck(() => record.odometerKm, { editing: true });
  const [items, setItems] = useState<EditableMaintenanceItem[]>(() =>
    itemsFromSerialized(record.items),
  );
  const [state, form, pending] = useFormAction<MaintenanceActionResult>(async (prev, formData) => {
    const result = await updateMaintenanceRecordAction(prev, formData);
    if (result.ok) {
      router.refresh();
      onClose();
    }
    return result;
  }, null);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("editRecord")}
      description={record.serviceName}
      size="xl"
    >
      <ActionForm data-edit-form={record.id} form={form} confirm={checkOdometer} className="space-y-4">
        <input type="hidden" name="recordId" value={record.id} />
        <input type="hidden" name="vehicleId" value={record.vehicleId} />
        <input type="hidden" name="distanceUnit" value={distanceUnit} />
        <input type="hidden" name="storedOdometerKm" value={record.odometerKm ?? ""} />
        {record.scheduleId ? (
          <input type="hidden" name="scheduleId" value={record.scheduleId} />
        ) : null}

        {state?.error ? <Alert variant="error">{tErrors(state.error)}</Alert> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="edit-performedAt" required>
              {t("performedAt")}
            </Label>
            <Input
              id="edit-performedAt"
              name="performedAt"
              type="date"
              required
              defaultValue={record.performedAt.slice(0, 10)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-odometer">
              {t("odometer")} ({distanceUnitLabel(distanceUnit)})
            </Label>
            <Input
              id="edit-odometer"
              name="odometerKm"
              type="number"
              min={0}
              defaultValue={formDistanceValue(record.odometerKm, distanceUnit)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-cost">{t("cost")} ({record.currency})</Label>
            <Input
              id="edit-cost"
              name="costEuros"
              type="number"
              min={0}
              step="0.01"
              defaultValue={record.costCents > 0 ? (record.costCents / 100).toFixed(2) : undefined}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-vendor">{t("vendor")}</Label>
            <Input id="edit-vendor" name="vendorName" defaultValue={record.vendorName ?? undefined} />
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-border-subtle bg-muted/30 p-3">
          <h4 className="text-sm font-semibold text-foreground">{t("items.title")}</h4>
          <MaintenanceItemsEditor
            items={items}
            onChange={setItems}
            suggestedCategories={suggestedCategoriesForTemplateSlug(record.templateSlug)}
            idPrefix="edit-item"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="edit-note">{t("note")}</Label>
          <MarkdownEditor id="edit-note" name="note" rows={4} defaultValue={record.note} />
        </div>

        {record.scheduleId ? (
          <label className="flex min-h-[24px] items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              name="saveAsDefault"
              value="true"
              className="h-4 w-4 rounded border-border accent-[var(--accent)]"
            />
            {t("saveAsDefault")}
          </label>
        ) : null}
      </ActionForm>

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
          {t("cancelAdd")}
        </Button>
        <Button
          type="button"
          disabled={pending}
          onClick={() => {
            const form = document.querySelector<HTMLFormElement>(
              `form[data-edit-form="${record.id}"]`,
            );
            form?.requestSubmit();
          }}
        >
          {pending ? t("saving") : t("saveChanges")}
        </Button>
      </div>
    </Modal>
  );
}
