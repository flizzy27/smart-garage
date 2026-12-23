"use client";

import { useTranslations } from "next-intl";
import {
  changePasswordAction,
  signOutOtherSessionsAction,
  type AuthActionResult,
} from "@/lib/actions/auth";
import { ActionForm, useFormAction } from "@/components/ui/ActionForm";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PASSWORD_MIN_LENGTH } from "@/lib/validations/password";

function Result({ state, success }: { state: AuthActionResult | null; success: string }) {
  const t = useTranslations("pages.settings.account");
  if (state?.ok) return <Alert variant="success">{success}</Alert>;
  if (!state?.error) return null;
  return (
    <Alert variant="error">
      {t(`errors.${state.error}` as "errors.tooManyAttempts", { seconds: state.retryAfter ?? 0 })}
    </Alert>
  );
}

export function ChangePasswordForm({ hasSso }: { hasSso: boolean }) {
  const t = useTranslations("pages.settings.account.password");
  const [state, form, pending] = useFormAction<AuthActionResult>(
    changePasswordAction,
    null,
  );

  return (
    <ActionForm form={form} className="space-y-4">
      {hasSso ? <Alert variant="info">{t("sso")}</Alert> : null}
      <Result state={state} success={t("saved")} />
      <div className="space-y-2">
        <Label htmlFor="current-password" required>
          {t("current")}
        </Label>
        <Input
          id="current-password"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="new-password" required>
          {t("new")}
        </Label>
        <Input
          id="new-password"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          aria-describedby="new-password-hint"
          required
          minLength={PASSWORD_MIN_LENGTH}
        />
        <p id="new-password-hint" className="text-xs text-muted-foreground">
          {t("newHint", { min: PASSWORD_MIN_LENGTH })}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="repeat-password" required>
          {t("repeat")}
        </Label>
        <Input
          id="repeat-password"
          name="repeatPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
        />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? t("saving") : t("save")}
      </Button>
    </ActionForm>
  );
}

export function OtherDevices({ count }: { count: number }) {
  const t = useTranslations("pages.settings.account.devices");
  const [state, form, pending] = useFormAction<AuthActionResult>(
    signOutOtherSessionsAction,
    null,
  );

  return (
    <ActionForm form={form} className="space-y-4">
      <Result state={state} success={t("done")} />
      <p className="text-sm text-foreground">{t("count", { count })}</p>
      <Button type="submit" variant="secondary" disabled={pending || count === 0}>
        {pending ? t("signingOut") : t("signOut")}
      </Button>
    </ActionForm>
  );
}
