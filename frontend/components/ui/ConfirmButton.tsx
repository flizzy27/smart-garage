"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { SubmitFailureAlert } from "@/components/ui/ActionForm";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { useActionCall } from "@/lib/forms/use-action-call";

type ConfirmButtonProps = {
  label: string;
  /** What is about to be deleted, e.g. the title of the entry. */
  subject: string;
  /** What else changes when it is gone. */
  consequence?: string;
  action: () => Promise<{ ok: boolean } | void>;
  className?: string;
};

/** The form data a delete action expects, without rendering a form. */
export function formDataOf(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

/** Delete button that asks first. If deleting fails, the dialog says so. */
export function ConfirmButton({ label, subject, consequence, action, className }: ConfirmButtonProps) {
  const t = useTranslations("common.confirmDelete");
  const [open, setOpen] = useState(false);
  const { call, pending, failure, clearFailure } = useActionCall();

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className={className}
        onClick={() => {
          clearFailure();
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        title={t("title")}
        description={[t("description", { subject }), consequence].filter(Boolean).join(" ")}
        confirmLabel={pending ? t("pending") : t("confirm")}
        cancelLabel={t("cancel")}
        confirmVariant="danger"
        loading={pending}
        onConfirm={() => call(action, () => setOpen(false))}
        onCancel={() => setOpen(false)}
      >
        {failure ? <SubmitFailureAlert failure={failure} /> : null}
      </Dialog>
    </>
  );
}
