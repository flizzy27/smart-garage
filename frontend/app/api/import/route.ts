import { NextResponse } from "next/server";
import { importUserBackup } from "@/lib/export/backup";
import {
  authorizeUpload,
  MAX_BACKUP_BYTES,
  readLimitedBody,
  uploadError,
} from "@/lib/storage/upload-request";

export const dynamic = "force-dynamic";

export type ImportBackupResult = {
  ok: boolean;
  error?: "noFile" | "fileTooLarge" | "invalidJson" | "invalidBackup" | "importFailed";
  summary?: Awaited<ReturnType<typeof importUserBackup>>;
};

/** The body is the backup file itself, not a form. */
export async function POST(request: Request) {
  const auth = await authorizeUpload(request);
  if (!auth.ok) return auth.response;

  try {
    const text = await readLimitedBody(request, MAX_BACKUP_BYTES, (body) => body.text());
    const summary = await importUserBackup(auth.userId, JSON.parse(text));
    return NextResponse.json({ ok: true, summary } satisfies ImportBackupResult);
  } catch (error) {
    if (error instanceof SyntaxError) return uploadError("invalidJson", 400);
    const message = error instanceof Error ? error.message : "";
    if (message === "FILE_TOO_LARGE") return uploadError("fileTooLarge", 413);
    if (message === "INVALID_BACKUP" || message === "UNSUPPORTED_BACKUP") {
      return uploadError("invalidBackup", 400);
    }
    return uploadError("importFailed", 500);
  }
}
