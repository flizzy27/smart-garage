import { ZodError } from "zod";

/** Every code has a text under `actionErrors` in messages/{en,de}.json. */
export const ACTION_ERROR_CODES = [
  "offline",
  "failed",
  "sessionExpired",
  "vehicleNotFound",
  "notFound",
  "invalidInput",
  "volumeInvalid",
  "amountInvalid",
  "odometerInvalid",
  "dateInvalid",
  "titleInvalid",
  "nameInvalid",
  "textTooLong",
  "tagsInvalid",
  "intervalInvalid",
  "itemsInvalid",
  "timeInvalid",
  "noChannel",
  "settingsMissing",
  "sendFailed",
  "pushoverIncomplete",
  "telegramIncomplete",
  "noDelivery",
  "noEvent",
  "expenseFromService",
] as const;

export type ActionErrorCode = (typeof ACTION_ERROR_CODES)[number];

const BY_MESSAGE: Record<string, ActionErrorCode> = {
  UNAUTHORIZED: "sessionExpired",
  VEHICLE_NOT_FOUND: "vehicleNotFound",
  "Vehicle not found": "vehicleNotFound",
  FUEL_ENTRY_NOT_FOUND: "notFound",
  EXPENSE_NOT_FOUND: "notFound",
  EXPENSE_FROM_SERVICE: "expenseFromService",
  ODOMETER_LOG_NOT_FOUND: "notFound",
  MAINTENANCE_RECORD_NOT_FOUND: "notFound",
  "Maintenance record not found": "notFound",
  "Record not found": "notFound",
  "Schedule not found": "notFound",
  "Note not found": "notFound",
  ODOMETER_INVALID: "odometerInvalid",
  "Date required": "dateInvalid",
  "Approximate period required": "dateInvalid",
  "Invalid items payload": "itemsInvalid",
  "No notification channel enabled": "noChannel",
  "Save notification settings first": "settingsMissing",
  "Pushover user key and app token are required": "pushoverIncomplete",
  "Telegram bot token and chat ID are required": "telegramIncomplete",
  "Select at least one delivery option": "noDelivery",
  "Select at least one notification event": "noEvent",
};

const BY_FIELD: Record<string, ActionErrorCode> = {
  vehicleId: "vehicleNotFound",
  liters: "volumeInvalid",
  totalCostCents: "amountInvalid",
  amountCents: "amountInvalid",
  costCents: "amountInvalid",
  estimatedCostCents: "amountInvalid",
  odometerKm: "odometerInvalid",
  lastOdometerKm: "odometerInvalid",
  filledAt: "dateInvalid",
  occurredAt: "dateInvalid",
  performedAt: "dateInvalid",
  title: "titleInvalid",
  customName: "nameInvalid",
  stationName: "nameInvalid",
  vendorName: "nameInvalid",
  note: "textTooLong",
  notes: "textTooLong",
  content: "textTooLong",
  description: "textTooLong",
  tags: "tagsInvalid",
  intervalKm: "intervalInvalid",
  intervalMonths: "intervalInvalid",
  items: "itemsInvalid",
  scheduledTime: "timeInvalid",
  quietHoursStart: "timeInvalid",
  quietHoursEnd: "timeInvalid",
};

/** Turns anything thrown inside a Server Action into a code the UI can translate. */
export function actionErrorCode(error: unknown): ActionErrorCode {
  if (error instanceof ZodError) {
    const field = error.issues[0]?.path[0];
    // `parseItemsJson` validates a bare array, so its paths start with an index.
    if (typeof field === "number") return "itemsInvalid";
    return BY_FIELD[String(field)] ?? "invalidInput";
  }
  const known = error instanceof Error ? BY_MESSAGE[error.message] : undefined;
  if (known) return known;
  console.error("[action]", error);
  return "failed";
}
