"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Button } from "@/components/ui/Button";
import { ConfirmButton, formDataOf } from "@/components/ui/ConfirmButton";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Alert } from "@/components/ui/Alert";
import { removeShareFormAction, shareVehicleAction } from "@/lib/actions/sharing";
import type { SerializedShare } from "./VehicleDetailPanels";

type Props = {
  vehicleId: string;
  shares: SerializedShare[];
};

export function VehicleSharingPanel({ vehicleId, shares }: Props) {
  const t = useTranslations("vehicles.sharing");
  const router = useRouter();
  const boundAction = shareVehicleAction.bind(null, vehicleId);
  const [state, form, pending] = useFormAction(boundAction, null);

  useEffect(() => {
    if (state?.ok) router.refresh();
  }, [state?.ok, router]);

  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <h3 className="text-sm font-semibold text-foreground">{t("title")}</h3>
        <p className="text-xs text-muted-foreground">{t("subtitle")}</p>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
          <li>{t("scope.viewer")}</li>
          <li>{t("scope.editor")}</li>
          <li>{t("scope.private")}</li>
        </ul>
      </CardHeader>
      <CardContent className="space-y-4">
        {shares.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="space-y-2">
            {shares.map((share) => {
              const name = share.displayName ?? share.username;
              return (
                <li
                  key={share.id}
                  className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm"
                >
                  <div>
                    <p className="font-medium">{name}</p>
                    <p className="text-xs text-muted-foreground">
                      @{share.username} · {t(`roles.${share.role}`)}
                    </p>
                  </div>
                  <ConfirmButton
                    label={t("remove")}
                    className="px-2 py-1 text-xs"
                    subject={t("removeSubject", { name })}
                    consequence={t("removeHint", { name })}
                    action={() => removeShareFormAction(formDataOf({ shareId: share.id, vehicleId }))}
                  />
                </li>
              );
            })}
          </ul>
        )}

        {state?.error ? (
          <Alert variant="error">{t(`errors.${state.error}` as "errors.unknown")}</Alert>
        ) : null}

        <ActionForm form={form} className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
          <div className="space-y-1">
            <Label htmlFor="share-username">{t("username")}</Label>
            <Input id="share-username" name="username" required placeholder={t("usernamePlaceholder")} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="share-role">{t("role")}</Label>
            <Select id="share-role" name="role" defaultValue="VIEWER">
              <option value="VIEWER">{t("roles.VIEWER")}</option>
              <option value="EDITOR">{t("roles.EDITOR")}</option>
            </Select>
          </div>
          <Button type="submit" className="px-3 py-1.5 text-xs" disabled={pending}>
            {pending ? t("sharing") : t("share")}
          </Button>
        </ActionForm>
      </CardContent>
    </Card>
  );
}
