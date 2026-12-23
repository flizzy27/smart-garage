import { NextResponse } from "next/server";
import type { DocumentActionResult } from "@/lib/actions/documents";
import { mapDocumentError, uploadVehicleDocument } from "@/lib/services/documents";
import { getMaxUploadSizeBytes } from "@/lib/storage/paths";
import { authorizeUpload, readLimitedBody, uploadError } from "@/lib/storage/upload-request";
import { uploadDocumentSchema } from "@/lib/validations/document";

export const dynamic = "force-dynamic";

/** Room for the other form fields and the multipart framing. */
const FORM_OVERHEAD_BYTES = 1024 * 1024;

export async function POST(request: Request) {
  const auth = await authorizeUpload(request);
  if (!auth.ok) return auth.response;

  try {
    const formData = await readLimitedBody(
      request,
      getMaxUploadSizeBytes() + FORM_OVERHEAD_BYTES,
      (body) => body.formData(),
    );
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return uploadError("noFile", 400);

    const parsed = uploadDocumentSchema.parse({
      vehicleId: formData.get("vehicleId"),
      category: formData.get("category") || null,
      title: formData.get("title") || null,
      maintenanceRecordId: formData.get("maintenanceRecordId") || null,
      fuelEntryId: formData.get("fuelEntryId") || null,
    });

    await uploadVehicleDocument(parsed, file);
    return NextResponse.json({ ok: true } satisfies DocumentActionResult);
  } catch (error) {
    const code = mapDocumentError(error);
    return uploadError(code, code === "fileTooLarge" ? 413 : 400);
  }
}
