"use server";

import { revalidatePath } from "next/cache";
import {
  deleteVehicleDocument,
} from "@/lib/services/documents";

export type DocumentActionResult = {
  ok: boolean;
  error?: string;
};

function revalidateDocumentPaths(vehicleId?: string) {
  revalidatePath("/documents");
  if (vehicleId) {
    revalidatePath(`/vehicles/${vehicleId}`);
  }
}

export async function deleteDocumentAction(
  documentId: string,
  vehicleId?: string | null,
): Promise<DocumentActionResult> {
  try {
    await deleteVehicleDocument(documentId);
    revalidateDocumentPaths(vehicleId ?? undefined);
    return { ok: true };
  } catch {
    return { ok: false, error: "deleteFailed" };
  }
}

export async function deleteDocumentFormAction(
  documentId: string,
  vehicleId?: string | null,
): Promise<void> {
  await deleteDocumentAction(documentId, vehicleId);
}
