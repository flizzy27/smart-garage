import { getCurrentUserId } from "@/lib/auth/current-user";
import { prisma } from "@/lib/prisma";
import {
  createVehicleFileDocument,
  findAccessibleDocument,
  findDocumentForOwner,
  listFileDocumentsForOwner,
  serializeDocument,
  softDeleteDocument,
  type SerializedDocument,
} from "@/lib/repositories/documents";
import { findVehicleById } from "@/lib/repositories/vehicles";
import { isDocumentKey, isViewableInline } from "@/lib/storage/paths";
import { deleteStoredFile, saveVehicleDocument } from "@/lib/storage/local";
import type { UploadDocumentInput } from "@/lib/validations/document";

function mapError(error: unknown): string {
  if (error instanceof Error) {
    if (error.message === "INVALID_FILE_TYPE") return "invalidFileType";
    if (error.message === "FILE_TOO_LARGE") return "fileTooLarge";
    if (error.message === "VEHICLE_NOT_FOUND") return "vehicleNotFound";
  }
  return "uploadFailed";
}

export async function getDocumentsPageData(
  vehicleId?: string,
): Promise<{ documents: SerializedDocument[] }> {
  const ownerUserId = await getCurrentUserId();
  const rows = await listFileDocumentsForOwner(ownerUserId, vehicleId);

  return {
    documents: rows.map((row) =>
      serializeDocument(row, isViewableInline(row.mimeType)),
    ),
  };
}

export async function uploadVehicleDocument(
  input: UploadDocumentInput,
  file: File,
) {
  const ownerUserId = await getCurrentUserId();
  const vehicle = await findVehicleById(input.vehicleId, ownerUserId);
  if (!vehicle) throw new Error("VEHICLE_NOT_FOUND");

  if (input.maintenanceRecordId) {
    const record = await prisma.maintenanceRecord.findFirst({
      where: { id: input.maintenanceRecordId, vehicleId: input.vehicleId },
      select: { id: true },
    });
    if (!record) throw new Error("MAINTENANCE_RECORD_NOT_FOUND");
  }

  if (input.fuelEntryId) {
    const entry = await prisma.fuelEntry.findFirst({
      where: { id: input.fuelEntryId, vehicleId: input.vehicleId },
      select: { id: true },
    });
    if (!entry) throw new Error("FUEL_ENTRY_NOT_FOUND");
  }

  const saved = await saveVehicleDocument(input.vehicleId, file);
  const document = await createVehicleFileDocument({
    vehicleId: input.vehicleId,
    uploadedByUserId: ownerUserId,
    file: saved,
    category: input.category ?? null,
    title: input.title ?? null,
    purpose: input.maintenanceRecordId || input.fuelEntryId ? "RECEIPT" : undefined,
    maintenanceRecordId: input.maintenanceRecordId ?? null,
    fuelEntryId: input.fuelEntryId ?? null,
  });

  return document.id;
}

export async function deleteVehicleDocument(documentId: string) {
  const ownerUserId = await getCurrentUserId();
  const document = await findDocumentForOwner(documentId, ownerUserId);
  if (!document) throw new Error("DOCUMENT_NOT_FOUND");

  await softDeleteDocument(documentId, ownerUserId);
  if (isDocumentKey(document.storageKey)) {
    await deleteStoredFile(document.storageKey);
  }
}

export async function getDocumentForDownload(
  documentId: string,
  userId: string,
) {
  const document = await findAccessibleDocument(documentId, userId);
  if (!document || !isDocumentKey(document.storageKey)) return null;
  return document;
}

export { mapError as mapDocumentError };
