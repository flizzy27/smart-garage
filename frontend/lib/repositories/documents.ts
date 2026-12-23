import type { DocumentCategory, DocumentPurpose } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { vehicleAccessWhere } from "@/lib/vehicles/access";
import type { SavedFile } from "@/lib/storage/local";

const fileDocumentPurposes: DocumentPurpose[] = [
  "VEHICLE_DOCUMENT",
  "RECEIPT",
  "OTHER",
];

export type SerializedDocument = {
  id: string;
  vehicleId: string | null;
  vehicleName: string | null;
  title: string | null;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  purpose: DocumentPurpose;
  category: DocumentCategory | null;
  createdAt: string;
  isViewable: boolean;
};

const documentInclude = {
  vehicle: {
    select: {
      id: true,
      make: true,
      model: true,
      licensePlate: true,
      ownerUserId: true,
    },
  },
} as const;

type DocumentRow = Awaited<
  ReturnType<
    typeof prisma.document.findMany<{ include: typeof documentInclude }>
  >
>[number];

function vehicleLabel(
  vehicle: DocumentRow["vehicle"],
): string | null {
  if (!vehicle) return null;
  const name = [vehicle.make, vehicle.model].filter(Boolean).join(" ");
  return name || vehicle.licensePlate || null;
}

export function serializeDocument(
  document: DocumentRow,
  isViewable: boolean,
): SerializedDocument {
  return {
    id: document.id,
    vehicleId: document.vehicleId,
    vehicleName: vehicleLabel(document.vehicle),
    title: document.title,
    originalFilename: document.originalFilename,
    mimeType: document.mimeType,
    sizeBytes: Number(document.sizeBytes),
    purpose: document.purpose,
    category: document.category,
    createdAt: document.createdAt.toISOString(),
    isViewable,
  };
}

export async function createVehicleFileDocument(input: {
  vehicleId: string;
  uploadedByUserId: string;
  file: SavedFile;
  purpose?: DocumentPurpose;
  category?: DocumentCategory | null;
  title?: string | null;
  maintenanceRecordId?: string | null;
  fuelEntryId?: string | null;
}) {
  return prisma.document.create({
    data: {
      vehicleId: input.vehicleId,
      uploadedByUserId: input.uploadedByUserId,
      purpose: input.purpose ?? "VEHICLE_DOCUMENT",
      category: input.category ?? null,
      title: input.title?.trim() || null,
      maintenanceRecordId: input.maintenanceRecordId ?? null,
      fuelEntryId: input.fuelEntryId ?? null,
      originalFilename: input.file.originalFilename,
      storageKey: input.file.storageKey,
      mimeType: input.file.mimeType,
      sizeBytes: input.file.sizeBytes,
    },
  });
}

export async function createVehicleImageDocument(
  vehicleId: string,
  uploadedByUserId: string,
  file: SavedFile,
) {
  return prisma.document.create({
    data: {
      vehicleId,
      uploadedByUserId,
      purpose: "VEHICLE_IMAGE",
      originalFilename: file.originalFilename,
      storageKey: file.storageKey,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    },
  });
}

export async function listFileDocumentsForOwner(
  ownerUserId: string,
  vehicleId?: string,
) {
  return prisma.document.findMany({
    where: {
      deletedAt: null,
      purpose: { in: fileDocumentPurposes },
      vehicle: {
        ownerUserId,
        deletedAt: null,
        ...(vehicleId ? { id: vehicleId } : {}),
      },
    },
    include: documentInclude,
    orderBy: [{ createdAt: "desc" }],
  });
}

export type Receipt = { id: string; name: string };

/**
 * Receipts by the id of their service or fill-up. Only for vehicles the user
 * owns: documents stay private when a vehicle is shared.
 */
export async function listReceipts(
  ownerUserId: string,
  link: "maintenanceRecordId" | "fuelEntryId",
  vehicleId?: string,
): Promise<Record<string, Receipt[]>> {
  const documents = await prisma.document.findMany({
    where: {
      deletedAt: null,
      [link]: { not: null },
      vehicle: { ownerUserId, deletedAt: null, ...(vehicleId ? { id: vehicleId } : {}) },
    },
    select: { id: true, title: true, originalFilename: true, maintenanceRecordId: true, fuelEntryId: true },
    orderBy: { createdAt: "asc" },
  });
  const receipts: Record<string, Receipt[]> = {};
  for (const document of documents) {
    (receipts[document[link]!] ??= []).push({
      id: document.id,
      name: document.title || document.originalFilename,
    });
  }
  return receipts;
}

/**
 * Receipts follow a moved fill-up, but only between vehicles of one owner:
 * an editor must not take the owner's receipts to a vehicle of their own.
 */
export async function moveFuelReceipts(
  fuelEntryId: string,
  vehicleId: string,
  vehicleOwnerUserId: string,
) {
  return prisma.document.updateMany({
    where: { fuelEntryId, vehicle: { ownerUserId: vehicleOwnerUserId } },
    data: { vehicleId },
  });
}

export async function findDocumentForOwner(documentId: string, ownerUserId: string) {
  return prisma.document.findFirst({
    where: {
      id: documentId,
      deletedAt: null,
      OR: [
        {
          vehicle: { ownerUserId, deletedAt: null },
        },
        // Uploading to a shared vehicle gives no lasting right to the file.
        { uploadedByUserId: ownerUserId, vehicleId: null },
      ],
    },
    include: documentInclude,
  });
}

/**
 * Documents a user is allowed to *view*: everything of their own vehicles, only
 * the photos of shared ones (documents and receipts stay private to the owner),
 * and files they uploaded without a vehicle.
 * Mutations (delete) stay owner-scoped via {@link findDocumentForOwner}.
 */
export async function findAccessibleDocument(documentId: string, userId: string) {
  return prisma.document.findFirst({
    where: {
      id: documentId,
      deletedAt: null,
      OR: [
        { vehicle: { ownerUserId: userId, deletedAt: null } },
        { vehicle: vehicleAccessWhere(userId), purpose: "VEHICLE_IMAGE" },
        { uploadedByUserId: userId, vehicleId: null },
      ],
    },
    include: documentInclude,
  });
}

export async function findDocumentById(id: string) {
  return prisma.document.findFirst({
    where: { id, deletedAt: null },
  });
}

export async function softDeleteDocument(documentId: string, ownerUserId: string) {
  const document = await findDocumentForOwner(documentId, ownerUserId);
  if (!document) return null;

  return prisma.document.update({
    where: { id: documentId },
    data: { deletedAt: new Date() },
  });
}

export async function softDeleteVehicleImages(vehicleId: string) {
  return prisma.document.updateMany({
    where: {
      vehicleId,
      purpose: "VEHICLE_IMAGE",
      deletedAt: null,
    },
    data: { deletedAt: new Date() },
  });
}
