import { z } from "zod";

/** No car gets there, and the database could not store much more. */
export const MAX_ODOMETER_KM = 5_000_000;

export const optionalOdometerSchema = z.coerce
  .number()
  .int()
  .min(0)
  .max(MAX_ODOMETER_KM)
  .optional()
  .nullable();
