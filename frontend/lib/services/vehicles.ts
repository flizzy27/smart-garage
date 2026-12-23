import { prisma } from "@/lib/prisma";
import { createOdometerLogEntry } from "@/lib/repositories/odometer";
import { INITIAL_READING, recordManualOdometer } from "@/lib/repositories/vehicle-odometer";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { todayIsoDate } from "@/lib/regional/date";
import { MAX_ODOMETER_KM } from "@/lib/validations/odometer";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { resolveCatalogModelYear } from "@/lib/catalog/resolve-spec";
import {
  createVehicleImageDocument,
  softDeleteVehicleImages,
} from "@/lib/repositories/documents";
import {
  countAccessibleVehicles,
  createVehicle,
  findAccessibleVehicle,
  listAccessibleVehicles,
  softDeleteVehicle,
  updateVehicle,
  updateVehicleOdometer,
  upsertVehicleCurrentSpec,
  type CreateVehicleData,
} from "@/lib/repositories/vehicles";
import { saveCustomFieldValuesForVehicle } from "@/lib/repositories/custom-fields";
import { readCustomFieldValues } from "@/lib/domain/custom-fields";
import { resolveVehicleAccess } from "@/lib/vehicles/access";
import { assertImageFile, saveVehicleImage } from "@/lib/storage/local";
import { updateFactoryPower } from "@/lib/repositories/modifications";
import type { VehicleWithRelations } from "@/lib/repositories/vehicles";
import { parseVehicleMetadata } from "@/lib/domain/vehicle-metadata";
import { formDistanceValue } from "@/lib/regional/distance";
import { sanitizeDistanceUnit } from "@/lib/settings/sanitize";
import { HIDEABLE_VEHICLE_FIELDS, type HideableVehicleField } from "@/lib/settings/types";
import {
  parseVehicleFormData,
  type VehicleFormInput,
} from "@/lib/validations/vehicle";
import { ZodError } from "zod";

export type VehicleActionError = {
  code: string;
  field?: string;
};

export type VehicleActionResult =
  | { success: true; vehicleId: string }
  | { success: false; error: VehicleActionError };

function mapZodError(error: ZodError): VehicleActionError {
  const issue = error.issues[0];
  return {
    code: issue?.message ?? "validationFailed",
    field: issue?.path[0]?.toString(),
  };
}

function mapError(error: unknown): VehicleActionError {
  if (error instanceof ZodError) {
    return mapZodError(error);
  }
  if (error instanceof Error) {
    if (error.message === "FILE_TOO_LARGE") return { code: "IMAGE_TOO_LARGE" };
    if (error.message === "INVALID_FILE_TYPE") return { code: "INVALID_IMAGE_TYPE" };
    return { code: error.message };
  }
  return { code: "unknown" };
}

/** Fields the user switched off are not submitted: keep what is stored. */
function keepUnsubmittedFields(formData: FormData, stored: VehicleWithRelations) {
  const values: Record<HideableVehicleField, unknown> = {
    ...stored,
    engineCode: stored.currentSpecs?.engineCode,
    engineDescription: stored.currentSpecs?.engineDescription,
    powerPs: stored.currentSpecs?.powerPs,
    powerKw: stored.currentSpecs?.powerKw,
    torqueNm: stored.currentSpecs?.torqueNm,
    displacementCc: stored.currentSpecs?.displacementCc,
    fuelType: stored.currentSpecs?.fuelType,
    bodyType: stored.currentSpecs?.bodyType,
    driveType: stored.currentSpecs?.driveType,
    color: parseVehicleMetadata(stored.metadata).color,
  };
  for (const field of HIDEABLE_VEHICLE_FIELDS) {
    if (!formData.has(field)) formData.set(field, String(values[field] ?? ""));
  }
}

/** Miles are shown rounded, so saving them unchanged must not move the km. */
function submittedOdometerKm(formData: FormData, input: VehicleFormInput, storedKm: number) {
  const shown = formDistanceValue(storedKm, sanitizeDistanceUnit(formData.get("distanceUnit")));
  return formData.get("currentOdometerKm") === String(shown) ? storedKm : input.currentOdometerKm;
}

function readImage(formData: FormData): File | null {
  const image = formData.get("image");
  if (!(image instanceof File) || image.size === 0) return null;
  assertImageFile(image);
  return image;
}

async function buildVehiclePayload(
  input: VehicleFormInput,
  ownerUserId: string,
): Promise<CreateVehicleData> {
  if (input.entryMode === "manual") {
    const modelLabel = [input.model, input.variantName]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ");

    const engineDescription =
      input.engineDescription?.trim() ||
      input.manualEngineName?.trim() ||
      null;

    const spec = {
      engineCode: input.engineCode ?? null,
      engineDescription,
      powerKw: input.powerKw ?? null,
      powerPs: input.powerPs ?? null,
      torqueNm: input.torqueNm ?? null,
      fuelType: input.fuelType ?? null,
      displacementCc: input.displacementCc ?? null,
      bodyType: input.bodyType ?? null,
      driveType: input.driveType ?? null,
      transmissionTypes: null,
      productionYearFrom: input.productionYear,
      productionYearTo: input.productionYear,
      rawCatalog: null,
    };

    return {
      ownerUserId,
      manufacturerId: null,
      catalogModelYearId: null,
      make: input.make!.trim(),
      model: modelLabel,
      productionYear: input.productionYear,
      year: input.productionYear,
      vin: input.vin || null,
      hsn: input.hsn || null,
      tsn: input.tsn || null,
      licensePlate: input.licensePlate,
      currentOdometerKm: input.currentOdometerKm,
      color: input.color,
      notes: input.notes,
      factorySpec: spec,
      currentSpec: {
        engineCode: spec.engineCode,
        engineDescription: spec.engineDescription,
        powerKw: spec.powerKw,
        powerPs: spec.powerPs,
        torqueNm: spec.torqueNm,
        fuelType: spec.fuelType,
        displacementCc: spec.displacementCc,
        bodyType: spec.bodyType,
        driveType: spec.driveType,
        transmissionTypes: null,
      },
    };
  }

  const catalog = await resolveCatalogModelYear(input.catalogModelYearId!);
  if (!catalog || catalog.manufacturerId !== input.manufacturerId) {
    throw new Error("CATALOG_NOT_FOUND");
  }

  const factorySpec = {
    engineCode: catalog.engineCode,
    engineDescription: catalog.engineDescription,
    powerKw: catalog.powerKw,
    powerPs: catalog.powerPs,
    torqueNm: catalog.torqueNm,
    fuelType: catalog.fuelType,
    displacementCc: catalog.displacementCc,
    cylinders: catalog.cylinders,
    doors: catalog.doors,
    seats: catalog.seats,
    bodyType: catalog.bodyType,
    driveType: catalog.driveType,
    transmissionTypes: catalog.transmissionTypes,
    productionYearFrom: catalog.productionYearFrom,
    productionYearTo: catalog.productionYearTo,
    rawCatalog: catalog.rawCatalog,
  };

  const currentSpec = {
    engineCode: input.engineCode ?? catalog.engineCode,
    engineDescription: input.engineDescription ?? catalog.engineDescription,
    powerKw: input.powerKw ?? catalog.powerKw,
    powerPs: input.powerPs ?? catalog.powerPs,
    torqueNm: input.torqueNm ?? catalog.torqueNm,
    fuelType: input.fuelType ?? catalog.fuelType,
    displacementCc: input.displacementCc ?? catalog.displacementCc,
    cylinders: catalog.cylinders,
    doors: catalog.doors,
    seats: catalog.seats,
    bodyType: input.bodyType ?? catalog.bodyType,
    driveType: input.driveType ?? catalog.driveType,
    transmissionTypes: catalog.transmissionTypes,
  };

  return {
    ownerUserId,
    manufacturerId: input.manufacturerId,
    catalogModelYearId: input.catalogModelYearId ?? null,
    make: catalog.make,
    model: catalog.model,
    productionYear: input.productionYear,
    year: input.productionYear,
    vin: input.vin || null,
    hsn: input.hsn || null,
    tsn: input.tsn || null,
    licensePlate: input.licensePlate,
    currentOdometerKm: input.currentOdometerKm,
    color: input.color,
    notes: input.notes,
    // The base that modifications are added to, so it follows a corrected value.
    factorySpec: {
      ...factorySpec,
      powerKw: currentSpec.powerKw,
      powerPs: currentSpec.powerPs,
      torqueNm: currentSpec.torqueNm,
    },
    currentSpec,
  };
}

export async function getVehiclesForCurrentUser() {
  const userId = await getCurrentUserId();
  return listAccessibleVehicles(userId);
}

export async function getVehicleForCurrentUser(id: string) {
  const userId = await getCurrentUserId();
  return findAccessibleVehicle(id, userId);
}

export async function getVehicleCountForCurrentUser() {
  const userId = await getCurrentUserId();
  return countAccessibleVehicles(userId);
}

async function todayFor(userId: string) {
  const { timezone } = await findPreferencesForUser(userId);
  return new Date(todayIsoDate(timezone));
}

export async function updateOdometerForCurrentUser(
  vehicleId: string,
  currentOdometerKm: number,
): Promise<{ success: boolean; error?: VehicleActionError }> {
  try {
    if (!Number.isInteger(currentOdometerKm) || currentOdometerKm < 0 || currentOdometerKm > MAX_ODOMETER_KM) {
      return { success: false, error: { code: "mileageInvalid" } };
    }
    const userId = await getCurrentUserId();
    const result = await updateVehicleOdometer(vehicleId, userId, currentOdometerKm);
    if (result.count === 0) {
      return { success: false, error: { code: "notFound" } };
    }
    await recordManualOdometer(prisma, {
      vehicleId,
      userId,
      odometerKm: currentOdometerKm,
      day: await todayFor(userId),
    });
    return { success: true };
  } catch {
    return { success: false, error: { code: "unknown" } };
  }
}

export async function createVehicleForCurrentUser(
  formData: FormData,
): Promise<VehicleActionResult> {
  try {
    const ownerUserId = await getCurrentUserId();
    const image = readImage(formData);
    const input = parseVehicleFormData(formData);
    const payload = await buildVehiclePayload(input, ownerUserId);
    const vehicle = await createVehicle(payload);
    // Without its own entry this reading would be lost once a later one is deleted.
    if (vehicle.currentOdometerKm > 0) {
      await createOdometerLogEntry({
        vehicleId: vehicle.id,
        userId: ownerUserId,
        odometerKm: vehicle.currentOdometerKm,
        recordedAt: await todayFor(ownerUserId),
        source: INITIAL_READING,
      });
    }

    const { seedDefaultSchedulesForVehicle } = await import(
      "@/lib/services/maintenance"
    );
    await seedDefaultSchedulesForVehicle(vehicle.id);

    await saveCustomFieldValuesForVehicle(
      ownerUserId,
      vehicle.id,
      readCustomFieldValues(formData),
    );

    if (image) {
      const saved = await saveVehicleImage(vehicle.id, image);
      await createVehicleImageDocument(vehicle.id, ownerUserId, saved);
    }

    return { success: true, vehicleId: vehicle.id };
  } catch (error) {
    return { success: false, error: mapError(error) };
  }
}

export async function updateVehicleForCurrentUser(
  vehicleId: string,
  formData: FormData,
): Promise<VehicleActionResult> {
  try {
    const userId = await getCurrentUserId();
    const access = await resolveVehicleAccess(userId, vehicleId);
    if (!access?.canEdit) {
      return { success: false, error: { code: "notFound" } };
    }

    const existing = await findAccessibleVehicle(vehicleId, userId);
    if (!existing) {
      return { success: false, error: { code: "notFound" } };
    }

    const image = readImage(formData);
    keepUnsubmittedFields(formData, existing);
    const input = parseVehicleFormData(formData);
    input.currentOdometerKm = submittedOdometerKm(formData, input, existing.currentOdometerKm);
    const payload = await buildVehiclePayload(input, existing.ownerUserId);
    const { ownerUserId: ownerId, factorySpec, ...updateData } = payload;
    void ownerId;

    const result = await updateVehicle(vehicleId, existing.ownerUserId, updateData);
    if (result.count === 0) {
      return { success: false, error: { code: "notFound" } };
    }

    if (input.currentOdometerKm !== existing.currentOdometerKm) {
      await recordManualOdometer(prisma, {
        vehicleId,
        userId,
        odometerKm: input.currentOdometerKm,
        day: await todayFor(userId),
      });
    }

    await upsertVehicleCurrentSpec(vehicleId, payload.currentSpec);
    // The form shows factory + modifications, so the base is what remains
    // without them. Later changes to modifications are calculated from it.
    await updateFactoryPower(vehicleId, factorySpec);

    // Custom fields belong to the vehicle owner, so a shared editor fills in the
    // owner's field definitions rather than accidentally creating their own.
    await saveCustomFieldValuesForVehicle(
      existing.ownerUserId,
      vehicleId,
      readCustomFieldValues(formData),
    );

    if (image) {
      const saved = await saveVehicleImage(vehicleId, image);
      await softDeleteVehicleImages(vehicleId);
      await createVehicleImageDocument(vehicleId, userId, saved);
    }

    return { success: true, vehicleId };
  } catch (error) {
    return { success: false, error: mapError(error) };
  }
}

export async function deleteVehicleForCurrentUser(
  vehicleId: string,
): Promise<{ success: boolean; error?: VehicleActionError }> {
  try {
    const ownerUserId = await getCurrentUserId();
    const result = await softDeleteVehicle(vehicleId, ownerUserId);
    if (result.count === 0) {
      return { success: false, error: { code: "notFound" } };
    }
    await softDeleteVehicleImages(vehicleId);
    return { success: true };
  } catch (error) {
    return { success: false, error: mapError(error) };
  }
}
