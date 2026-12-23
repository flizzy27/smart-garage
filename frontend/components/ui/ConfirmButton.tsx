"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { SubmitFailureAlert } from "@/components/ui/ActionForm";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { submitFailure, type SubmitFailure } from "@/lib/forms/submit-failure";

type ConfirmButtonProps = {
  label: string;
  /** What is about to be deleted, e.g. the title of the entry. */
  subject: string;
  action: () => Promise<{ ok: boolean } | void>;
  className?: string;
};

/** Delete button that asks first. If deleting fails, the dialog says so. */
export function ConfirmButton({ label, subject, action, className }: ConfirmButtonProps) {
  const t = useTranslations("common.confirmDelete");
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<SubmitFailure | null>(null);
  const [pending, startTransition] = useTransition();

  const confirm = () =>
    startTransition(async () => {
      try {
        const result = await action();
        if (result?.ok === false) setFailure("failed");
        else setOpen(false);
      } catch (error) {
        setFailure(submitFailure(error));
      }
    });

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className={className}
        onClick={() => {
          setFailure(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        title={t("title")}
        description={t("description", { subject })}
        confirmLabel={pending ? t("pending") : t("confirm")}
        cancelLabel={t("cancel")}
        confirmVariant="danger"
        loading={pending}
        onConfirm={confirm}
        onCancel={() => setOpen(false)}
      >
        {failure ? <SubmitFailureAlert failure={failure} /> : null}
      </Dialog>
    </>
  );
}
