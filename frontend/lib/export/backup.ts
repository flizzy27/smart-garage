import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { APP_VERSION } from "@/lib/app-version";
import {
  deleteStoredFile,
  extensionForMime,
  readStoredFile,
  restoreStoredFile,
} from "@/lib/storage/local";
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  ALLOWED_IMAGE_MIME_TYPES,
  isDocumentKey,
  isOwnBackgroundKey,
} from "@/lib/storage/paths";
import { clampBackgroundBlur } from "@/lib/theme/presets";
import { vehicleAccessWhere } from "@/lib/vehicles/access";

const BACKUP_FORMAT = "smart-garage-user-backup";
/**
 * Version 3 adds odometer logs and user-defined custom fields. Version 4 adds
 * full and missed fill-ups, receipts on fill-ups, the starting odometer of a
 * schedule, the insurance reminder period and the two deadline events.
 *
 * Older backups stay restorable: a restore wipes and rebuilds the user's data,
 * so anything an older file does not carry comes back empty or with its default,
 * which is exactly what it was when the file was written.
 */
const BACKUP_SCHEMA_VERSION = 4;
const SUPPORTED_SCHEMA_VERSIONS = [2, 3, 4];

type JsonRecord = Record<string, unknown>;

function stringifyBigInts<T>(value: T): T {
  if (typeof value === "bigint") return value.toString() as T;
  if (value instanceof Date) return value.toISOString() as T;
  if (Array.isArray(value)) return value.map(stringifyBigInts) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, stringifyBigInts(item)]),
    ) as T;
  }
  return value;
}

function dateOrNull(value: unknown): Date | null {
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function bigintOrNull(value: unknown): bigint | null {
  if (value == null || value === "") return null;
  return BigInt(String(value));
}

function bigintOrZero(value: unknown): bigint {
  return value == null || value === "" ? BigInt(0) : BigInt(String(value));
}

function textOrNull(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function intOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : null;
}

/** Same limits as in the forms. */
function reminderWeeks(value: unknown, fallback: number): number {
  const weeks = Number(value);
  return Number.isInteger(weeks) && weeks >= 1 && weeks <= 52 ? weeks : fallback;
}

function jsonOrUndefined(value: unknown): Prisma.InputJsonValue | undefined {
  return value == null ? undefined : (value as Prisma.InputJsonValue);
}

function rowsOf(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.filter((row) => row !== null && typeof row === "object")
    : [];
}

const SAFE_ID = /^[\w-]{1,64}$/;

/**
 * Maps the ids in a backup to the ids to write. An id is kept when it is free
 * or `reusable` (the user's own row); if another user's row has it, the import
 * gets a fresh one, so a backup can never address data it does not own.
 */
function planIds<T extends { id: string }>(
  rows: JsonRecord[],
  existing: T[],
  reusable: (row: T) => boolean,
): Map<string, string> {
  const taken = new Set(existing.filter((row) => !reusable(row)).map((row) => row.id));
  return new Map(
    rows.map((row) => {
      const id = String(row.id);
      return [id, row.id != null && SAFE_ID.test(id) && !taken.has(id) ? id : randomUUID()];
    }),
  );
}

function idsOf(rows: JsonRecord[]) {
  return { id: { in: rows.map((row) => String(row.id)) } };
}

async function documentWithFile(document: {
  storageKey: string;
  [key: string]: unknown;
}) {
  try {
    if (!isDocumentKey(document.storageKey)) throw new Error("INVALID_STORAGE_KEY");
    const file = await readStoredFile(document.storageKey);
    return {
      ...document,
      fileBase64: file.toString("base64"),
    };
  } catch {
    return {
      ...document,
      fileBase64: null,
      fileMissing: true,
    };
  }
}

async function preferencesWithBackground(userId: string) {
  const preferences = await prisma.userPreferences.findUnique({ where: { userId } });
  if (!isOwnBackgroundKey(userId, preferences?.backgroundImageKey)) return preferences;
  const file = await readStoredFile(preferences!.backgroundImageKey!).catch(() => null);
  return { ...preferences, backgroundFileBase64: file?.toString("base64") ?? null };
}

export async function buildUserExport(userId: string) {
  // Everything on the user's own vehicles, including what people they share
  // with added, plus their own entries on vehicles shared with them.
  const vehicleRows = {
    vehicle: { deletedAt: null },
    OR: [{ createdByUserId: userId }, { vehicle: { ownerUserId: userId } }],
  };

  const [
    user,
    preferences,
    notificationSettings,
    vehicles,
    maintenanceRecords,
    expenses,
    fuelEntries,
    documents,
    noteTags,
    notes,
    wishlistItems,
    odometerLogs,
    customFields,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, email: true, displayName: true },
    }),
    preferencesWithBackground(userId),
    prisma.userNotificationSettings.findUnique({
      where: { userId },
      // What was last sent or failed here says nothing about another installation.
      omit: {
        pushoverLastSentAt: true,
        pushoverLastError: true,
        pushoverLastErrorAt: true,
        telegramLastSentAt: true,
        telegramLastError: true,
        telegramLastErrorAt: true,
      },
    }),
    prisma.vehicle.findMany({
      where: { ownerUserId: userId, deletedAt: null },
      include: {
        factorySpecs: true,
        currentSpecs: true,
        modifications: true,
        maintenanceSchedules: {
          // Template ids differ per installation, the slug does not.
          include: { itemDefaults: true, template: { select: { slug: true } } },
        },
        inspections: true,
        insurancePolicies: true,
      },
    }),
    prisma.maintenanceRecord.findMany({
      where: vehicleRows,
      include: { items: true },
    }),
    prisma.expense.findMany({ where: vehicleRows }),
    prisma.fuelEntry.findMany({ where: vehicleRows }),
    prisma.document.findMany({
      where: {
        deletedAt: null,
        OR: [
          { uploadedByUserId: userId, vehicleId: null },
          { uploadedByUserId: userId, vehicle: { deletedAt: null } },
          { vehicle: { ownerUserId: userId, deletedAt: null } },
        ],
      },
    }),
    prisma.noteTag.findMany({ where: { ownerUserId: userId } }),
    prisma.note.findMany({
      where: { ownerUserId: userId },
      include: { tags: { select: { id: true } } },
    }),
    prisma.wishlistItem.findMany({ where: { userId } }),
    // Restoring deletes the user's vehicles, which cascades to these two.
    // They must be in the file or a restore would silently drop them.
    prisma.odometerLog.findMany({
      where: { vehicle: { ownerUserId: userId, deletedAt: null } },
    }),
    prisma.vehicleCustomField.findMany({
      where: { userId },
      include: { values: { where: { vehicle: { deletedAt: null } } } },
    }),
  ]);

  const documentsWithFiles = await Promise.all(documents.map(documentWithFile));

  return stringifyBigInts({
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    user,
    preferences,
    notificationSettings,
    vehicles,
    maintenanceRecords,
    expenses,
    fuelEntries,
    documents: documentsWithFiles,
    noteTags,
    notes: notes.map((note) => ({
      ...note,
      tagIds: note.tags.map((tag) => tag.id),
      tags: undefined,
    })),
    wishlistItems,
    odometerLogs,
    customFields,
  });
}

/**
 * Restores a backup into the user's account.
 *
 * The file is untrusted input: ids and references are resolved only through
 * `planIds`, storage keys are always generated here, and rows for vehicles the
 * file does not contain are skipped and counted.
 *
 * Vehicles, schedules, records, expenses and custom fields are updated in place
 * rather than deleted, because other users' shares and entries hang off them.
 */
export async function importUserBackup(userId: string, backup: unknown) {
  if (!backup || typeof backup !== "object") {
    throw new Error("INVALID_BACKUP");
  }

  const data = backup as JsonRecord;
  if (
    data.format !== BACKUP_FORMAT ||
    typeof data.schemaVersion !== "number" ||
    !SUPPORTED_SCHEMA_VERSIONS.includes(data.schemaVersion)
  ) {
    throw new Error("UNSUPPORTED_BACKUP");
  }

  const vehicles = rowsOf(data.vehicles);
  // odometerLogs and customFields are absent in v2 backups — an empty list is
  // the correct restore result there.
  const customFields = rowsOf(data.customFields);
  const noteTags = rowsOf(data.noteTags);
  const notes = rowsOf(data.notes);
  const wishlistItems = rowsOf(data.wishlistItems);

  let skipped = 0;
  const vehicleInFile = new Set(vehicles.map((vehicle) => String(vehicle.id)));
  function onKnownVehicle(value: unknown, optional = false): JsonRecord[] {
    const rows = rowsOf(value);
    const known = rows.filter((row) =>
      row.vehicleId == null ? optional : vehicleInFile.has(String(row.vehicleId)),
    );
    skipped += rows.length - known.length;
    return known;
  }

  const maintenanceRecords = onKnownVehicle(data.maintenanceRecords);
  const expenses = onKnownVehicle(data.expenses);
  const fuelEntries = onKnownVehicle(data.fuelEntries);
  const odometerLogs = onKnownVehicle(data.odometerLogs);
  const fieldValues = new Map(
    customFields.map((field) => [field, onKnownVehicle(field.values)]),
  );
  const documentsOnVehicles = onKnownVehicle(data.documents, true);
  const documents = documentsOnVehicles.filter((document) =>
    (document.purpose === "VEHICLE_IMAGE"
      ? ALLOWED_IMAGE_MIME_TYPES
      : ALLOWED_DOCUMENT_MIME_TYPES
    ).has(String(document.mimeType)),
  );
  skipped += documentsOnVehicles.length - documents.length;

  // ── Resolve ids and references ────────────────────────────────────────────
  const schedules = vehicles.flatMap((vehicle) => rowsOf(vehicle.maintenanceSchedules));
  const authored = { id: true, vehicleId: true, createdByUserId: true } as const;
  const [
    ownVehicles,
    takenVehicles,
    takenSchedules,
    takenRecords,
    takenExpenses,
    takenFuelEntries,
    takenOdometerLogs,
    takenDocuments,
    takenNotes,
    takenFields,
    templates,
    modelYears,
    manufacturers,
  ] = await Promise.all([
    prisma.vehicle.findMany({ where: { ownerUserId: userId }, select: { id: true } }),
    prisma.vehicle.findMany({
      where: idsOf(vehicles),
      select: { id: true, ownerUserId: true },
    }),
    prisma.vehicleMaintenanceSchedule.findMany({
      where: idsOf(schedules),
      select: { id: true, vehicleId: true },
    }),
    prisma.maintenanceRecord.findMany({ where: idsOf(maintenanceRecords), select: authored }),
    prisma.expense.findMany({ where: idsOf(expenses), select: authored }),
    prisma.fuelEntry.findMany({ where: idsOf(fuelEntries), select: authored }),
    prisma.odometerLog.findMany({ where: idsOf(odometerLogs), select: authored }),
    prisma.document.findMany({
      where: idsOf(documents),
      select: { id: true, vehicleId: true, uploadedByUserId: true, storageKey: true },
    }),
    prisma.note.findMany({ where: idsOf(notes), select: { id: true, ownerUserId: true } }),
    prisma.vehicleCustomField.findMany({
      where: idsOf(customFields),
      select: { id: true, userId: true },
    }),
    prisma.maintenanceTemplate.findMany({ select: { id: true, slug: true } }),
    prisma.catalogModelYear.findMany({
      where: { id: { in: vehicles.map((vehicle) => String(vehicle.catalogModelYearId)) } },
      select: { id: true },
    }),
    prisma.catalogManufacturer.findMany({
      where: { id: { in: vehicles.map((vehicle) => String(vehicle.manufacturerId)) } },
      select: { id: true },
    }),
  ]);

  const vehicleIds = planIds(vehicles, takenVehicles, (row) => row.ownerUserId === userId);
  const restoredVehicleIds = new Set(vehicleIds.values());
  const ownVehicleIds = new Set(ownVehicles.map((vehicle) => vehicle.id));
  const isOwnVehicle = (id: string | null) => id !== null && ownVehicleIds.has(id);
  /** Added by someone else to a vehicle that stays: left exactly as it is. */
  const keptIds = (rows: Array<{ id: string; vehicleId: string | null; authorId: string }>) =>
    new Set(
      rows
        .filter(
          (row) =>
            row.authorId !== userId &&
            isOwnVehicle(row.vehicleId) &&
            restoredVehicleIds.has(row.vehicleId!),
        )
        .map((row) => row.id),
    );
  const byCreator = <T extends { createdByUserId: string }>(rows: T[]) =>
    rows.map((row) => ({ ...row, authorId: row.createdByUserId }));
  const keptRecords = keptIds(byCreator(takenRecords));
  const keptExpenses = keptIds(byCreator(takenExpenses));
  const keptFuelEntries = keptIds(byCreator(takenFuelEntries));
  const keptOdometerLogs = keptIds(byCreator(takenOdometerLogs));
  const keptDocuments = keptIds(
    takenDocuments.map((row) => ({ ...row, authorId: row.uploadedByUserId })),
  );

  const onOwnVehicle = (row: { vehicleId: string | null }) => isOwnVehicle(row.vehicleId);
  const scheduleIds = planIds(schedules, takenSchedules, onOwnVehicle);
  const recordIds = planIds(maintenanceRecords, takenRecords, onOwnVehicle);
  const expenseIds = planIds(expenses, takenExpenses, onOwnVehicle);
  const fuelEntryIds = planIds(fuelEntries, takenFuelEntries, onOwnVehicle);
  const odometerLogIds = planIds(odometerLogs, takenOdometerLogs, onOwnVehicle);
  const isOwnDocument = (row: (typeof takenDocuments)[number]) =>
    onOwnVehicle(row) || (row.vehicleId === null && row.uploadedByUserId === userId);
  const documentIds = planIds(documents, takenDocuments, isOwnDocument);
  const noteIds = planIds(notes, takenNotes, (row) => row.ownerUserId === userId);
  const fieldIds = planIds(customFields, takenFields, (row) => row.userId === userId);

  const lookup = (ids: Map<string, string>, value: unknown) => ids.get(String(value)) ?? null;
  const templateIds = new Map(templates.map((template) => [template.id, template.id]));
  const templateIdsBySlug = new Map(templates.map((template) => [template.slug, template.id]));
  const modelYearIds = new Map(modelYears.map((row) => [row.id, row.id]));
  const manufacturerIds = new Map(manufacturers.map((row) => [row.id, row.id]));

  // ── Write new files first, so a failure leaves the old state complete ─────
  const newFiles: Array<{ storageKey: string; content: Buffer }> = [];
  const documentFiles = new Map<JsonRecord, { storageKey: string; sizeBytes: bigint }>();
  let missingFiles = 0;
  const currentKeys = new Map(
    takenDocuments
      .filter((row) => isOwnDocument(row) && isDocumentKey(row.storageKey))
      .map((row) => [row.id, row.storageKey]),
  );
  for (const document of documents) {
    if (keptDocuments.has(String(document.id))) continue;
    if (typeof document.fileBase64 !== "string") {
      // The export could not read this file. Keep the one still on disk, if any.
      const currentKey = currentKeys.get(String(document.id));
      const current = currentKey && (await readStoredFile(currentKey).catch(() => null));
      if (currentKey && current) {
        documentFiles.set(document, {
          storageKey: currentKey,
          sizeBytes: BigInt(current.length),
        });
        continue;
      }
      missingFiles += 1;
    }
    const folder = lookup(vehicleIds, document.vehicleId) ?? "unassigned";
    const storageKey = `vehicles/${folder}/documents/${randomUUID()}${extensionForMime(String(document.mimeType))}`;
    let sizeBytes = bigintOrZero(document.sizeBytes);
    if (typeof document.fileBase64 === "string") {
      const content = Buffer.from(document.fileBase64, "base64");
      sizeBytes = BigInt(content.length);
      newFiles.push({ storageKey, content });
    }
    documentFiles.set(document, { storageKey, sizeBytes });
  }

  const preferences = data.preferences as JsonRecord | null | undefined;
  let background: { backgroundImageKey: string; backgroundMimeType: string } | undefined;
  if (typeof preferences?.backgroundFileBase64 === "string") {
    const backgroundMimeType = String(preferences.backgroundMimeType);
    if (ALLOWED_IMAGE_MIME_TYPES.has(backgroundMimeType)) {
      const backgroundImageKey = `users/${userId}/background-${randomUUID()}${extensionForMime(backgroundMimeType)}`;
      newFiles.push({
        storageKey: backgroundImageKey,
        content: Buffer.from(preferences.backgroundFileBase64, "base64"),
      });
      background = { backgroundImageKey, backgroundMimeType };
    } else {
      skipped += 1;
    }
  } else if (preferences?.backgroundImageKey) {
    // Without a file in the backup the current background stays as it is.
    const current = await preferencesWithBackground(userId);
    if (!current || !("backgroundFileBase64" in current) || current.backgroundFileBase64 === null) {
      missingFiles += 1;
    }
  }

  let obsoleteKeys: string[];
  try {
    for (const file of newFiles) {
      await restoreStoredFile(file.storageKey, file.content);
    }
    // The default limit of 5 s is too short for years of entries on a slow NAS.
    obsoleteKeys = await prisma.$transaction(writeBackup, {
      maxWait: 30_000,
      timeout: 600_000,
    });
  } catch (error) {
    await Promise.all(
      newFiles.map((file) => deleteStoredFile(file.storageKey).catch(() => undefined)),
    );
    throw error;
  }

  await Promise.all(obsoleteKeys.map((key) => deleteStoredFile(key)));

  return {
    vehicles: vehicles.length,
    maintenanceRecords: maintenanceRecords.length,
    expenses: expenses.length,
    fuelEntries: fuelEntries.length,
    documents: documents.length,
    notes: notes.length,
    wishlistItems: wishlistItems.length,
    odometerLogs: odometerLogs.length,
    customFields: customFields.length,
    skipped,
    missingFiles,
  };

  /** Runs in one transaction; returns the storage keys that are no longer used. */
  async function writeBackup(tx: Prisma.TransactionClient): Promise<string[]> {
    const ownVehicle = { vehicle: { ownerUserId: userId } };
    const ownEntry = { ...ownVehicle, createdByUserId: userId };
    const vehicleRemoved = { ownerUserId: userId, id: { notIn: [...restoredVehicleIds] } };

    const obsoleteDocuments = {
      OR: [
        { uploadedByUserId: userId, vehicleId: null },
        { uploadedByUserId: userId, ...ownVehicle },
        { vehicle: vehicleRemoved },
      ],
    };
    const reusedKeys = new Set([...documentFiles.values()].map((file) => file.storageKey));
    const oldKeys = (
      await tx.document.findMany({ where: obsoleteDocuments, select: { storageKey: true } })
    )
      .map((document) => document.storageKey)
      .filter((key) => isDocumentKey(key) && !reusedKeys.has(key));
    const oldBackground = await tx.userPreferences.findUnique({
      where: { userId },
      select: { backgroundImageKey: true },
    });
    if (background && isOwnBackgroundKey(userId, oldBackground?.backgroundImageKey)) {
      oldKeys.push(oldBackground!.backgroundImageKey!);
    }

    await tx.document.deleteMany({ where: obsoleteDocuments });
    await tx.note.deleteMany({ where: { ownerUserId: userId } });
    await tx.noteTag.deleteMany({ where: { ownerUserId: userId } });
    await tx.wishlistItem.deleteMany({ where: { userId } });
    await tx.fuelEntry.deleteMany({ where: ownEntry });
    await tx.odometerLog.deleteMany({ where: ownEntry });
    await tx.vehicle.deleteMany({ where: vehicleRemoved });
    await tx.vehicleFactorySpec.deleteMany({ where: ownVehicle });
    await tx.vehicleCurrentSpec.deleteMany({ where: ownVehicle });
    await tx.vehicleModification.deleteMany({ where: ownVehicle });
    await tx.vehicleInspection.deleteMany({ where: ownVehicle });
    await tx.insurancePolicy.deleteMany({ where: ownVehicle });
    await tx.maintenanceItemDefault.deleteMany({ where: { schedule: ownVehicle } });
    await tx.maintenanceItem.deleteMany({ where: { record: ownEntry } });
    await tx.vehicleCustomFieldValue.deleteMany({ where: { field: { userId }, ...ownVehicle } });

    // The ids were planned before the files were written. If another user's row
    // has taken one since, the upserts below would overwrite it, so give up.
    const id = { id: true } as const;
    const planned = (ids: Map<string, string>) => ({ id: { in: [...ids.values()] } });
    const conflicts = [
      ...(await tx.vehicle.findMany({
        where: { ...planned(vehicleIds), ownerUserId: { not: userId } },
        select: id,
      })),
      ...(await tx.vehicleMaintenanceSchedule.findMany({
        where: { ...planned(scheduleIds), NOT: ownVehicle },
        select: id,
      })),
      ...(await tx.maintenanceRecord.findMany({
        where: { ...planned(recordIds), NOT: ownEntry },
        select: id,
      })).filter((row) => !keptRecords.has(row.id)),
      ...(await tx.expense.findMany({
        where: { ...planned(expenseIds), NOT: ownEntry },
        select: id,
      })).filter((row) => !keptExpenses.has(row.id)),
      ...(await tx.vehicleCustomField.findMany({
        where: { ...planned(fieldIds), userId: { not: userId } },
        select: id,
      })),
    ];
    if (conflicts.length > 0) throw new Error("BACKUP_CONFLICT");

    // Rows updated in place below: drop only the ones the backup does not have.
    const notIn = (ids: Map<string, string>) => {
      const wanted = new Set(ids.values());
      return (row: { id: string }) => !wanted.has(row.id);
    };
    const oldExpenses = await tx.expense.findMany({ where: ownEntry, select: id });
    for (const row of oldExpenses.filter(notIn(expenseIds))) {
      await tx.expense.delete({ where: { id: row.id } });
    }
    const oldRecords = await tx.maintenanceRecord.findMany({ where: ownEntry, select: id });
    for (const row of oldRecords.filter(notIn(recordIds))) {
      await tx.maintenanceRecord.delete({ where: { id: row.id } });
    }
    const oldSchedules = await tx.vehicleMaintenanceSchedule.findMany({
      where: ownVehicle,
      select: id,
    });
    for (const row of oldSchedules.filter(notIn(scheduleIds))) {
      await tx.vehicleMaintenanceSchedule.delete({ where: { id: row.id } });
    }
    const oldFields = await tx.vehicleCustomField.findMany({ where: { userId }, select: id });
    for (const row of oldFields.filter(notIn(fieldIds))) {
      await tx.vehicleCustomField.delete({ where: { id: row.id } });
    }

    if (preferences) {
      await tx.userPreferences.upsert({
        where: { userId },
        create: {
          userId,
          theme: String(preferences.theme ?? "system"),
          locale: String(preferences.locale ?? "de"),
          timezone: String(preferences.timezone ?? "Europe/Berlin"),
          currency: String(preferences.currency ?? "EUR"),
          distanceUnit: String(preferences.distanceUnit ?? "km"),
          volumeUnit: String(preferences.volumeUnit ?? "l"),
          hiddenVehicleFields: String(preferences.hiddenVehicleFields ?? ""),
          designPreset: String(preferences.designPreset ?? "default"),
          backgroundBlurPx: clampBackgroundBlur(Number(preferences.backgroundBlurPx ?? 8)),
          ...background,
          quickFuelEnabled: Boolean(preferences.quickFuelEnabled ?? true),
          maintenanceDueSoonKm: intOrNull(preferences.maintenanceDueSoonKm) ?? 1500,
          maintenanceDueSoonDays:
            intOrNull(preferences.maintenanceDueSoonDays) ?? 30,
        },
        update: {
          theme: String(preferences.theme ?? "system"),
          locale: String(preferences.locale ?? "de"),
          timezone: String(preferences.timezone ?? "Europe/Berlin"),
          currency: String(preferences.currency ?? "EUR"),
          distanceUnit: String(preferences.distanceUnit ?? "km"),
          volumeUnit: String(preferences.volumeUnit ?? "l"),
          hiddenVehicleFields: String(preferences.hiddenVehicleFields ?? ""),
          designPreset: String(preferences.designPreset ?? "default"),
          backgroundBlurPx: clampBackgroundBlur(Number(preferences.backgroundBlurPx ?? 8)),
          ...background,
          quickFuelEnabled: Boolean(preferences.quickFuelEnabled ?? true),
          maintenanceDueSoonKm: intOrNull(preferences.maintenanceDueSoonKm) ?? 1500,
          maintenanceDueSoonDays:
            intOrNull(preferences.maintenanceDueSoonDays) ?? 30,
        },
      });
    }

    const notifications = data.notificationSettings as JsonRecord | null | undefined;
    if (notifications) {
      await tx.userNotificationSettings.upsert({
        where: { userId },
        create: {
          userId,
          pushoverEnabled: Boolean(notifications.pushoverEnabled),
          pushoverUserKey: textOrNull(notifications.pushoverUserKey),
          pushoverAppToken: textOrNull(notifications.pushoverAppToken),
          telegramEnabled: Boolean(notifications.telegramEnabled),
          telegramBotToken: textOrNull(notifications.telegramBotToken),
          telegramChatId: textOrNull(notifications.telegramChatId),
          eventMaintenanceOverdue: Boolean(
            notifications.eventMaintenanceOverdue ?? true,
          ),
          eventMaintenanceDueSoon: Boolean(
            notifications.eventMaintenanceDueSoon ?? true,
          ),
          eventMaintenanceLogged: false,
          eventExpenseAdded: false,
          eventOdometerReminder: Boolean(notifications.eventOdometerReminder),
          eventInspectionDue: Boolean(notifications.eventInspectionDue ?? true),
          eventInsuranceExpiring: Boolean(notifications.eventInsuranceExpiring ?? true),
          odometerReminderDays: intOrNull(notifications.odometerReminderDays) ?? 7,
          deliveryImmediate: Boolean(notifications.deliveryImmediate ?? true),
          deliveryScheduled: Boolean(notifications.deliveryScheduled),
          scheduledTime: textOrNull(notifications.scheduledTime) ?? "08:00",
          scheduledDays:
            textOrNull(notifications.scheduledDays) ?? "MO,TU,WE,TH,FR,SA,SU",
          minIntervalHours: intOrNull(notifications.minIntervalHours) ?? 6,
          quietHoursEnabled: Boolean(notifications.quietHoursEnabled),
          quietHoursStart: textOrNull(notifications.quietHoursStart) ?? "22:00",
          quietHoursEnd: textOrNull(notifications.quietHoursEnd) ?? "07:00",
          timezone: textOrNull(notifications.timezone) ?? "Europe/Berlin",
          lastMaintenanceAlertAt: dateOrNull(notifications.lastMaintenanceAlertAt),
          lastOdometerReminderAt: dateOrNull(notifications.lastOdometerReminderAt),
        },
        update: {
          pushoverEnabled: Boolean(notifications.pushoverEnabled),
          pushoverUserKey: textOrNull(notifications.pushoverUserKey),
          pushoverAppToken: textOrNull(notifications.pushoverAppToken),
          telegramEnabled: Boolean(notifications.telegramEnabled),
          telegramBotToken: textOrNull(notifications.telegramBotToken),
          telegramChatId: textOrNull(notifications.telegramChatId),
          eventMaintenanceOverdue: Boolean(
            notifications.eventMaintenanceOverdue ?? true,
          ),
          eventMaintenanceDueSoon: Boolean(
            notifications.eventMaintenanceDueSoon ?? true,
          ),
          eventMaintenanceLogged: false,
          eventExpenseAdded: false,
          eventOdometerReminder: Boolean(notifications.eventOdometerReminder),
          eventInspectionDue: Boolean(notifications.eventInspectionDue ?? true),
          eventInsuranceExpiring: Boolean(notifications.eventInsuranceExpiring ?? true),
          odometerReminderDays: intOrNull(notifications.odometerReminderDays) ?? 7,
          deliveryImmediate: Boolean(notifications.deliveryImmediate ?? true),
          deliveryScheduled: Boolean(notifications.deliveryScheduled),
          scheduledTime: textOrNull(notifications.scheduledTime) ?? "08:00",
          scheduledDays:
            textOrNull(notifications.scheduledDays) ?? "MO,TU,WE,TH,FR,SA,SU",
          minIntervalHours: intOrNull(notifications.minIntervalHours) ?? 6,
          quietHoursEnabled: Boolean(notifications.quietHoursEnabled),
          quietHoursStart: textOrNull(notifications.quietHoursStart) ?? "22:00",
          quietHoursEnd: textOrNull(notifications.quietHoursEnd) ?? "07:00",
          timezone: textOrNull(notifications.timezone) ?? "Europe/Berlin",
          lastMaintenanceAlertAt: dateOrNull(notifications.lastMaintenanceAlertAt),
          lastOdometerReminderAt: dateOrNull(notifications.lastOdometerReminderAt),
        },
      });
    }

    for (const vehicle of vehicles) {
      const vehicleId = vehicleIds.get(String(vehicle.id))!;
      const vehicleData = {
        ownerUserId: userId,
        deletedAt: null,
        catalogModelYearId: lookup(modelYearIds, vehicle.catalogModelYearId),
        manufacturerId: lookup(manufacturerIds, vehicle.manufacturerId),
        make: textOrNull(vehicle.make),
        model: textOrNull(vehicle.model),
        productionYear: intOrNull(vehicle.productionYear),
        year: intOrNull(vehicle.year),
        vin: textOrNull(vehicle.vin),
        hsn: textOrNull(vehicle.hsn),
        tsn: textOrNull(vehicle.tsn),
        licensePlate: textOrNull(vehicle.licensePlate),
        color: textOrNull(vehicle.color),
        currentOdometerKm: intOrNull(vehicle.currentOdometerKm) ?? 0,
        purchaseDate: dateOrNull(vehicle.purchaseDate),
        purchasePriceCents: bigintOrNull(vehicle.purchasePriceCents),
        purchaseCurrency: textOrNull(vehicle.purchaseCurrency) ?? "EUR",
        notes: textOrNull(vehicle.notes),
        metadata: jsonOrUndefined(vehicle.metadata) ?? Prisma.DbNull,
        createdAt: dateOrNull(vehicle.createdAt) ?? new Date(),
        updatedAt: dateOrNull(vehicle.updatedAt) ?? new Date(),
      };
      await tx.vehicle.upsert({
        where: { id: vehicleId },
        create: { id: vehicleId, ...vehicleData },
        update: vehicleData,
      });

      const factorySpecs = vehicle.factorySpecs as JsonRecord | null | undefined;
      if (factorySpecs) {
        await tx.vehicleFactorySpec.create({
          data: {
            vehicleId,
            engineCode: textOrNull(factorySpecs.engineCode),
            engineDescription: textOrNull(factorySpecs.engineDescription),
            powerKw: intOrNull(factorySpecs.powerKw),
            powerPs: intOrNull(factorySpecs.powerPs),
            torqueNm: intOrNull(factorySpecs.torqueNm),
            fuelType: textOrNull(factorySpecs.fuelType) as never,
            displacementCc: intOrNull(factorySpecs.displacementCc),
            cylinders: intOrNull(factorySpecs.cylinders),
            doors: intOrNull(factorySpecs.doors),
            seats: intOrNull(factorySpecs.seats),
            bodyType: textOrNull(factorySpecs.bodyType) as never,
            driveType: textOrNull(factorySpecs.driveType) as never,
            transmissionTypes: jsonOrUndefined(factorySpecs.transmissionTypes),
            productionYearFrom: intOrNull(factorySpecs.productionYearFrom),
            productionYearTo: intOrNull(factorySpecs.productionYearTo),
            rawCatalog: jsonOrUndefined(factorySpecs.rawCatalog),
            createdAt: dateOrNull(factorySpecs.createdAt) ?? new Date(),
          },
        });
      }

      const currentSpecs = vehicle.currentSpecs as JsonRecord | null | undefined;
      if (currentSpecs) {
        await tx.vehicleCurrentSpec.create({
          data: {
            vehicleId,
            engineCode: textOrNull(currentSpecs.engineCode),
            engineDescription: textOrNull(currentSpecs.engineDescription),
            powerKw: intOrNull(currentSpecs.powerKw),
            powerPs: intOrNull(currentSpecs.powerPs),
            torqueNm: intOrNull(currentSpecs.torqueNm),
            fuelType: textOrNull(currentSpecs.fuelType) as never,
            displacementCc: intOrNull(currentSpecs.displacementCc),
            cylinders: intOrNull(currentSpecs.cylinders),
            doors: intOrNull(currentSpecs.doors),
            seats: intOrNull(currentSpecs.seats),
            bodyType: textOrNull(currentSpecs.bodyType) as never,
            driveType: textOrNull(currentSpecs.driveType) as never,
            transmissionTypes: jsonOrUndefined(currentSpecs.transmissionTypes),
            updatedAt: dateOrNull(currentSpecs.updatedAt) ?? new Date(),
          },
        });
      }

      for (const modification of rowsOf(vehicle.modifications)) {
        await tx.vehicleModification.create({
          data: {
            vehicleId,
            category: String(modification.category) as never,
            name: String(modification.name ?? "Modification"),
            description: textOrNull(modification.description),
            installedAt: dateOrNull(modification.installedAt),
            costCents: bigintOrNull(modification.costCents),
            currency: textOrNull(modification.currency) ?? "EUR",
            addedPowerKw: intOrNull(modification.addedPowerKw),
            addedPowerPs: intOrNull(modification.addedPowerPs),
            addedTorqueNm: intOrNull(modification.addedTorqueNm),
            notes: textOrNull(modification.notes),
            isCustom: Boolean(modification.isCustom),
            createdAt: dateOrNull(modification.createdAt) ?? new Date(),
            updatedAt: dateOrNull(modification.updatedAt) ?? new Date(),
          },
        });
      }

      for (const schedule of rowsOf(vehicle.maintenanceSchedules)) {
        const scheduleId = scheduleIds.get(String(schedule.id))!;
        const scheduleData = {
          vehicleId,
          templateId:
            lookup(templateIds, schedule.templateId) ??
            lookup(templateIdsBySlug, (schedule.template as JsonRecord | null)?.slug),
          customName: textOrNull(schedule.customName),
          category: String(schedule.category ?? "OTHER") as never,
          intervalKm: intOrNull(schedule.intervalKm),
          intervalMonths: intOrNull(schedule.intervalMonths),
          lastPerformedAt: dateOrNull(schedule.lastPerformedAt),
          lastOdometerKm: intOrNull(schedule.lastOdometerKm),
          baselineOdometerKm: intOrNull(schedule.baselineOdometerKm),
          nextDueAt: dateOrNull(schedule.nextDueAt),
          nextDueOdometerKm: intOrNull(schedule.nextDueOdometerKm),
          estimatedCostCents: bigintOrNull(schedule.estimatedCostCents),
          currency: textOrNull(schedule.currency) ?? "EUR",
          notes: textOrNull(schedule.notes),
          isActive: Boolean(schedule.isActive ?? true),
          dueStatus: String(schedule.dueStatus ?? "OK") as never,
          createdAt: dateOrNull(schedule.createdAt) ?? new Date(),
          updatedAt: dateOrNull(schedule.updatedAt) ?? new Date(),
        };
        await tx.vehicleMaintenanceSchedule.upsert({
          where: { id: scheduleId },
          create: { id: scheduleId, ...scheduleData },
          update: scheduleData,
        });

        for (const item of rowsOf(schedule.itemDefaults)) {
          await tx.maintenanceItemDefault.create({
            data: {
              scheduleId,
              category: String(item.category ?? "OTHER") as never,
              name: textOrNull(item.name),
              brand: textOrNull(item.brand),
              productName: textOrNull(item.productName),
              partNumber: textOrNull(item.partNumber),
              specification: textOrNull(item.specification),
              quantity: item.quantity == null ? null : Number(item.quantity),
              unit: textOrNull(item.unit) as never,
              customUnit: textOrNull(item.customUnit),
              costCents: bigintOrNull(item.costCents),
              currency: textOrNull(item.currency) ?? "EUR",
              supplierName: textOrNull(item.supplierName),
              notes: textOrNull(item.notes),
              sortOrder: intOrNull(item.sortOrder) ?? 0,
              createdAt: dateOrNull(item.createdAt) ?? new Date(),
              updatedAt: dateOrNull(item.updatedAt) ?? new Date(),
            },
          });
        }
      }

      for (const inspection of rowsOf(vehicle.inspections)) {
        await tx.vehicleInspection.create({
          data: {
            vehicleId,
            type: String(inspection.type) as never,
            nextDueAt: dateOrNull(inspection.nextDueAt) ?? new Date(),
            lastPerformedAt: dateOrNull(inspection.lastPerformedAt),
            reminderWeeksBefore: reminderWeeks(inspection.reminderWeeksBefore, 4),
            stickerNumber: textOrNull(inspection.stickerNumber),
            notes: textOrNull(inspection.notes),
            createdAt: dateOrNull(inspection.createdAt) ?? new Date(),
            updatedAt: dateOrNull(inspection.updatedAt) ?? new Date(),
          },
        });
      }

      for (const policy of rowsOf(vehicle.insurancePolicies)) {
        await tx.insurancePolicy.create({
          data: {
            vehicleId,
            provider: String(policy.provider ?? ""),
            policyNumber: textOrNull(policy.policyNumber),
            premiumCents: bigintOrZero(policy.premiumCents),
            currency: textOrNull(policy.currency) ?? "EUR",
            sfClass: textOrNull(policy.sfClass),
            coverageType: String(policy.coverageType ?? "LIABILITY") as never,
            startDate: dateOrNull(policy.startDate) ?? new Date(),
            endDate: dateOrNull(policy.endDate) ?? new Date(),
            autoRenew: Boolean(policy.autoRenew ?? true),
            reminderWeeksBefore: reminderWeeks(policy.reminderWeeksBefore, 8),
            notes: textOrNull(policy.notes),
            createdAt: dateOrNull(policy.createdAt) ?? new Date(),
            updatedAt: dateOrNull(policy.updatedAt) ?? new Date(),
          },
        });
      }
    }

    for (const record of maintenanceRecords) {
      if (keptRecords.has(String(record.id))) continue;
      const recordId = recordIds.get(String(record.id))!;
      const recordData = {
        vehicleId: vehicleIds.get(String(record.vehicleId))!,
        scheduleId: lookup(scheduleIds, record.scheduleId),
        performedAt: dateOrNull(record.performedAt) ?? new Date(),
        odometerKm: intOrNull(record.odometerKm),
        costCents: bigintOrZero(record.costCents),
        currency: textOrNull(record.currency) ?? "EUR",
        vendorName: textOrNull(record.vendorName),
        title: textOrNull(record.title),
        note: textOrNull(record.note),
        createdByUserId: userId,
        createdAt: dateOrNull(record.createdAt) ?? new Date(),
        updatedAt: dateOrNull(record.updatedAt) ?? new Date(),
      };
      await tx.maintenanceRecord.upsert({
        where: { id: recordId },
        create: { id: recordId, ...recordData },
        update: recordData,
      });

      for (const item of rowsOf(record.items)) {
        await tx.maintenanceItem.create({
          data: {
            recordId,
            category: String(item.category ?? "OTHER") as never,
            name: textOrNull(item.name),
            brand: textOrNull(item.brand),
            productName: textOrNull(item.productName),
            partNumber: textOrNull(item.partNumber),
            specification: textOrNull(item.specification),
            quantity: item.quantity == null ? null : Number(item.quantity),
            unit: textOrNull(item.unit) as never,
            customUnit: textOrNull(item.customUnit),
            costCents: bigintOrNull(item.costCents),
            currency: textOrNull(item.currency) ?? "EUR",
            supplierName: textOrNull(item.supplierName),
            notes: textOrNull(item.notes),
            sortOrder: intOrNull(item.sortOrder) ?? 0,
            createdAt: dateOrNull(item.createdAt) ?? new Date(),
            updatedAt: dateOrNull(item.updatedAt) ?? new Date(),
          },
        });
      }
    }

    for (const expense of expenses) {
      if (keptExpenses.has(String(expense.id))) continue;
      const expenseId = expenseIds.get(String(expense.id))!;
      const expenseData = {
        vehicleId: vehicleIds.get(String(expense.vehicleId))!,
        category: String(expense.category ?? "OTHER") as never,
        occurredAt: dateOrNull(expense.occurredAt) ?? new Date(),
        amountCents: bigintOrZero(expense.amountCents),
        currency: textOrNull(expense.currency) ?? "EUR",
        odometerKm: intOrNull(expense.odometerKm),
        maintenanceRecordId: lookup(recordIds, expense.maintenanceRecordId),
        description: textOrNull(expense.description),
        createdByUserId: userId,
        createdAt: dateOrNull(expense.createdAt) ?? new Date(),
        updatedAt: dateOrNull(expense.updatedAt) ?? new Date(),
      };
      await tx.expense.upsert({
        where: { id: expenseId },
        create: { id: expenseId, ...expenseData },
        update: expenseData,
      });
    }

    for (const entry of fuelEntries) {
      if (keptFuelEntries.has(String(entry.id))) continue;
      await tx.fuelEntry.create({
        data: {
          id: fuelEntryIds.get(String(entry.id)),
          vehicleId: vehicleIds.get(String(entry.vehicleId))!,
          filledAt: dateOrNull(entry.filledAt) ?? new Date(),
          odometerKm: intOrNull(entry.odometerKm),
          liters: entry.liters == null ? null : Number(entry.liters),
          totalCostCents: bigintOrZero(entry.totalCostCents),
          currency: textOrNull(entry.currency) ?? "EUR",
          isFullTank: Boolean(entry.isFullTank ?? true),
          missedPrevious: Boolean(entry.missedPrevious),
          stationName: textOrNull(entry.stationName),
          note: textOrNull(entry.note),
          createdByUserId: userId,
          createdAt: dateOrNull(entry.createdAt) ?? new Date(),
          updatedAt: dateOrNull(entry.updatedAt) ?? new Date(),
        },
      });
    }

    for (const document of documents) {
      const file = documentFiles.get(document);
      if (!file) continue;
      await tx.document.create({
        data: {
          id: documentIds.get(String(document.id)),
          uploadedByUserId: userId,
          vehicleId: lookup(vehicleIds, document.vehicleId),
          maintenanceRecordId: lookup(recordIds, document.maintenanceRecordId),
          expenseId: lookup(expenseIds, document.expenseId),
          fuelEntryId: lookup(fuelEntryIds, document.fuelEntryId),
          purpose: String(document.purpose ?? "OTHER") as never,
          category: textOrNull(document.category) as never,
          title: textOrNull(document.title),
          originalFilename: String(document.originalFilename ?? "file"),
          storageKey: file.storageKey,
          mimeType: String(document.mimeType),
          sizeBytes: file.sizeBytes,
          width: intOrNull(document.width),
          height: intOrNull(document.height),
          sha256: textOrNull(document.sha256),
          deletedAt: dateOrNull(document.deletedAt),
          createdAt: dateOrNull(document.createdAt) ?? new Date(),
          updatedAt: dateOrNull(document.updatedAt) ?? new Date(),
        },
      });
    }

    const tagIdsByFileId = new Map<string, string>();
    for (const tag of noteTags) {
      const created = await tx.noteTag.create({
        data: {
          ownerUserId: userId,
          name: String(tag.name ?? "Tag"),
          createdAt: dateOrNull(tag.createdAt) ?? new Date(),
        },
      });
      tagIdsByFileId.set(String(tag.id), created.id);
    }

    // Notes and wishes may also point at a vehicle someone shares with the user.
    const accessible = vehicleAccessWhere(userId);
    for (const vehicle of await tx.vehicle.findMany({ where: accessible, select: id })) {
      if (!vehicleIds.has(vehicle.id)) vehicleIds.set(vehicle.id, vehicle.id);
    }
    const linkedRecords = await tx.maintenanceRecord.findMany({
      where: {
        id: { in: notes.map((note) => String(note.maintenanceRecordId)) },
        vehicle: accessible,
      },
      select: id,
    });
    for (const record of linkedRecords) {
      if (!recordIds.has(record.id)) recordIds.set(record.id, record.id);
    }

    for (const note of notes) {
      const tagIds = Array.isArray(note.tagIds)
        ? note.tagIds.flatMap((id) => tagIdsByFileId.get(String(id)) ?? [])
        : [];
      await tx.note.create({
        data: {
          id: noteIds.get(String(note.id)),
          ownerUserId: userId,
          title: String(note.title ?? "Note"),
          content: String(note.content ?? ""),
          vehicleId: lookup(vehicleIds, note.vehicleId),
          maintenanceTemplateId: lookup(templateIds, note.maintenanceTemplateId),
          maintenanceRecordId: lookup(recordIds, note.maintenanceRecordId),
          isPinned: Boolean(note.isPinned),
          createdAt: dateOrNull(note.createdAt) ?? new Date(),
          updatedAt: dateOrNull(note.updatedAt) ?? new Date(),
          tags: { connect: tagIds.map((id) => ({ id })) },
        },
      });
    }

    for (const log of odometerLogs) {
      if (keptOdometerLogs.has(String(log.id))) continue;
      await tx.odometerLog.create({
        data: {
          id: odometerLogIds.get(String(log.id)),
          vehicleId: vehicleIds.get(String(log.vehicleId))!,
          odometerKm: intOrNull(log.odometerKm) ?? 0,
          recordedAt: dateOrNull(log.recordedAt) ?? new Date(),
          source: textOrNull(log.source) ?? "manual",
          note: textOrNull(log.note),
          createdByUserId: userId,
          createdAt: dateOrNull(log.createdAt) ?? new Date(),
          updatedAt: dateOrNull(log.updatedAt) ?? new Date(),
        },
      });
    }

    for (const field of customFields) {
      const fieldId = fieldIds.get(String(field.id))!;
      const fieldData = {
        userId,
        label: String(field.label ?? "Field"),
        fieldType: textOrNull(field.fieldType) ?? "TEXT",
        unit: textOrNull(field.unit),
        position: intOrNull(field.position) ?? 0,
        createdAt: dateOrNull(field.createdAt) ?? new Date(),
        updatedAt: dateOrNull(field.updatedAt) ?? new Date(),
      };
      await tx.vehicleCustomField.upsert({
        where: { id: fieldId },
        create: { id: fieldId, ...fieldData },
        update: fieldData,
      });

      for (const value of fieldValues.get(field) ?? []) {
        await tx.vehicleCustomFieldValue.create({
          data: {
            fieldId,
            vehicleId: vehicleIds.get(String(value.vehicleId))!,
            value: String(value.value ?? ""),
            createdAt: dateOrNull(value.createdAt) ?? new Date(),
            updatedAt: dateOrNull(value.updatedAt) ?? new Date(),
          },
        });
      }
    }

    for (const item of wishlistItems) {
      await tx.wishlistItem.create({
        data: {
          userId,
          vehicleId: lookup(vehicleIds, item.vehicleId),
          title: String(item.title ?? "Wishlist item"),
          description: textOrNull(item.description),
          category: String(item.category ?? "OTHER") as never,
          status: String(item.status ?? "IDEA") as never,
          priority: intOrNull(item.priority) ?? 0,
          targetDate: dateOrNull(item.targetDate),
          url: textOrNull(item.url),
          estimatedCostCents: bigintOrNull(item.estimatedCostCents),
          currency: textOrNull(item.currency) ?? "EUR",
          plannedMake: textOrNull(item.plannedMake),
          plannedModel: textOrNull(item.plannedModel),
          plannedYear: intOrNull(item.plannedYear),
          plannedBudgetCents: bigintOrNull(item.plannedBudgetCents),
          createdAt: dateOrNull(item.createdAt) ?? new Date(),
          updatedAt: dateOrNull(item.updatedAt) ?? new Date(),
        },
      });
    }

    return oldKeys;
  }
}

/**
 * Quoted text cell. A leading ' stops spreadsheets from running it as a formula.
 * Many split at semicolons whatever the quotes say, so what follows one, or a
 * line break, can become a cell of its own.
 */
function csvCell(value: string): string {
  const inner = value.replace(/([;\r\n]["\s]*)(?=[=+\-@])/g, "$1'");
  const safe = /^[=+\-@\t\r]/.test(inner) ? `'${inner}` : inner;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function expensesToCsv(
  expenses: Array<{
    occurredAt: Date;
    category: string;
    amountCents: bigint;
    currency: string;
    description: string | null;
    vehicleId: string;
  }>,
  vehicleNames: Map<string, string>,
): string {
  const header = "date,category,amount,currency,vehicle,description";
  const rows = expenses.map((e) => {
    const amount = (Number(e.amountCents) / 100).toFixed(2);
    const vehicle = vehicleNames.get(e.vehicleId) ?? e.vehicleId;
    return `${e.occurredAt.toISOString().slice(0, 10)},${e.category},${amount},${csvCell(e.currency)},${csvCell(vehicle)},${csvCell(e.description ?? "")}`;
  });
  return [header, ...rows].join("\n");
}
