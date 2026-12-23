"use server";

import { revalidatePath } from "next/cache";
import { toBackupError } from "@/lib/backup/snapshot.mjs";
import {
  backUpNow,
  saveBackupSettings,
  type BackupErrorCode,
} from "@/lib/services/database-backup";

export type DatabaseBackupResult = {
  ok: boolean;
  error?: BackupErrorCode | "forbidden" | "keepInvalid";
};

function failure(error: unknown): DatabaseBackupResult {
  const message = error instanceof Error ? error.message : "";
  if (message === "FORBIDDEN") return { ok: false, error: "forbidden" };
  if (message === "INVALID_KEEP") return { ok: false, error: "keepInvalid" };
  return { ok: false, error: toBackupError(error).code };
}

export async function backUpNowAction(): Promise<DatabaseBackupResult> {
  try {
    const error = await backUpNow();
    revalidatePath("/[locale]/settings/data", "page");
    return error ? { ok: false, error } : { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function saveBackupSettingsAction(
  _previous: DatabaseBackupResult | null,
  formData: FormData,
): Promise<DatabaseBackupResult> {
  try {
    await saveBackupSettings({
      directory: String(formData.get("directory") ?? ""),
      keep: Number(formData.get("keep")),
    });
    revalidatePath("/[locale]/settings/data", "page");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
