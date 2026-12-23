"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { useFormAction } from "@/components/ui/ActionForm";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";

type Props = {
  /** Second return value of `useFormAction`; show its result next to the list. */
  form: ReturnType<typeof useFormAction>[1];
  pending: boolean;
  /** Hidden values the action needs, such as the id. */
  fields: Record<string, string>;
  /** What is deleted, e.g. "Fill-up · 12/1/2026 · €80". */
  subject: string;
  label: string;
  /** What else changes when it is gone. */
  consequence?: string;
};

/** Delete button that asks first. Deleting cannot be undone. */
export function ConfirmDeleteButton({ form, pending, fields, subject, label, consequence }: Props) {
  const t = useTranslations("confirmDelete");
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className="h-8 px-2 text-xs"
        aria-label={`${label}: ${subject}`}
        disabled={pending}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        title={t("title")}
        description={[subject, consequence, t("permanent")].filter(Boolean).join(" – ")}
        confirmLabel={label}
        cancelLabel={t("cancel")}
        confirmVariant="danger"
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          setOpen(false);
          const data = new FormData();
          for (const [name, value] of Object.entries(fields)) data.set(name, value);
          form.submit(data);
        }}
      />
    </>
  );
}
