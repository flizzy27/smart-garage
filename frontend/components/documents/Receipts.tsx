"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/Alert";
import { getDocumentUrl } from "@/lib/documents/urls";
import type { Receipt } from "@/lib/repositories/documents";
import { postUpload } from "@/lib/storage/post-upload";

type ReceiptsProps = {
  receipts?: Receipt[];
  /** Offers to attach a receipt to this fill-up. */
  attachTo?: { vehicleId: string; fuelEntryId: string };
};

/** Links to the receipts of one entry. */
export function Receipts({ receipts = [], attachTo }: ReceiptsProps) {
  const t = useTranslations("maintenance.receipt");
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (receipts.length === 0 && !attachTo) return null;

  const upload = async (file: File) => {
    if (!attachTo) return;
    setUploading(true);
    setError(null);
    const body = new FormData();
    body.set("vehicleId", attachTo.vehicleId);
    body.set("fuelEntryId", attachTo.fuelEntryId);
    body.set("file", file);
    const result = await postUpload("/api/documents", body, "uploadFailed");
    setUploading(false);
    if (result.ok) router.refresh();
    else setError(result.error ?? "uploadFailed");
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      {receipts.map((receipt) => (
        <a
          key={receipt.id}
          href={getDocumentUrl(receipt.id)}
          target="_blank"
          rel="noopener"
          aria-label={t("open", { name: receipt.name })}
          className="inline-flex min-h-8 max-w-full items-center rounded-lg border border-border px-2.5 font-medium text-foreground transition hover:bg-muted"
        >
          <span className="truncate">{receipt.name}</span>
        </a>
      ))}
      {attachTo ? (
        <label className="inline-flex min-h-8 cursor-pointer items-center rounded-lg px-2.5 font-medium text-muted-foreground transition focus-within:ring-2 focus-within:ring-accent hover:bg-muted">
          {uploading ? t("uploading") : t("title")}
          <input
            type="file"
            className="sr-only"
            accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
            disabled={uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Lets the same file be picked again after an error.
              event.target.value = "";
              if (file) void upload(file);
            }}
          />
        </label>
      ) : null}
      {error ? (
        <Alert variant="error">{t(`errors.${error}` as "errors.uploadFailed")}</Alert>
      ) : null}
    </div>
  );
}
