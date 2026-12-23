import { shrinkPhoto } from "@/lib/storage/shrink-photo";

type UploadResult = { ok: boolean; error?: string };

/**
 * Sends an upload to a route handler. Server Actions cannot take it: their
 * body limit applies before the login check, so it stays low for everyone.
 */
export async function postUpload<T extends UploadResult>(
  url: string,
  body: FormData | File,
  fallbackError: NonNullable<T["error"]>,
): Promise<T | { ok: false; error: T["error"] | "fileTooLarge" }> {
  if (body instanceof FormData) await shrinkPhoto(body, "file");
  let status = 0;
  try {
    const response = await fetch(url, { method: "POST", body });
    status = response.status;
    const result = (await response.json()) as T;
    if (typeof result.ok === "boolean") return result;
  } catch {
    // Offline, or a reverse proxy answered with its own error page.
  }
  return { ok: false, error: status === 413 ? "fileTooLarge" : fallbackError };
}
