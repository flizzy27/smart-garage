import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/api-auth";
import { getDocumentForDownload } from "@/lib/services/documents";
import { readStoredFile } from "@/lib/storage/local";
import { ALLOWED_IMAGE_MIME_TYPES } from "@/lib/storage/paths";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ documentId: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { documentId } = await context.params;
  const document = await getDocumentForDownload(documentId, auth.userId);

  if (
    !document ||
    document.purpose !== "VEHICLE_IMAGE" ||
    !ALLOWED_IMAGE_MIME_TYPES.has(document.mimeType)
  ) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const buffer = await readStoredFile(document.storageKey);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": document.mimeType,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
