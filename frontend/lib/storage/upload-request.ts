import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/api-auth";

/** Close to the longest string Node can hold, which also bounds the export. */
export const MAX_BACKUP_BYTES = 500 * 1024 * 1024;

export function uploadError(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

/**
 * Server Actions compare Origin and Host before they run, route handlers do
 * not. SameSite cookies are no substitute: another app on the same NAS (same
 * host, other port) counts as the same site.
 */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return URL.canParse(origin) && new URL(origin).host === host?.split(",")[0].trim();
}

/** Every check that must pass before a byte of a large body is read. */
export async function authorizeUpload(request: Request) {
  if (!isSameOrigin(request)) {
    return { ok: false as const, response: uploadError("forbidden", 403) };
  }
  return requireApiUser();
}

/** Reads the body with `read`, throwing FILE_TOO_LARGE beyond `maxBytes`. */
export async function readLimitedBody<T>(
  request: Request,
  maxBytes: number,
  read: (body: Response) => Promise<T>,
): Promise<T> {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    throw new Error("FILE_TOO_LARGE");
  }

  let received = 0;
  const limited = request.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBytes) controller.error(new Error("FILE_TOO_LARGE"));
        else controller.enqueue(chunk);
      },
    }),
  );
  const contentType = request.headers.get("content-type");
  try {
    return await read(
      new Response(limited, contentType ? { headers: { "content-type": contentType } } : {}),
    );
  } catch (error) {
    if (received > maxBytes) throw new Error("FILE_TOO_LARGE");
    throw error;
  }
}
