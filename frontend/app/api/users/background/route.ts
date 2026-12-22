import { NextResponse } from "next/server";
import { readBackgroundImageForCurrentUser } from "@/lib/services/appearance";
import { ALLOWED_IMAGE_MIME_TYPES } from "@/lib/storage/paths";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const image = await readBackgroundImageForCurrentUser();
    if (!image || !ALLOWED_IMAGE_MIME_TYPES.has(image.mimeType)) {
      return new NextResponse(null, { status: 404 });
    }

    return new NextResponse(new Uint8Array(image.buffer), {
      headers: {
        "Content-Type": image.mimeType,
        "Cache-Control": "private, no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse(null, { status: 401 });
  }
}
