import { z } from "zod";
import { optionalEuroAmountSchema } from "@/lib/validations/money";
import { optionalOdometerSchema } from "@/lib/validations/odometer";

export const createFuelEntrySchema = z.object({
  vehicleId: z.string().min(1),
  filledAt: z.string().min(1),
  odometerKm: optionalOdometerSchema,
  liters: z.coerce.number().min(0).max(500).optional().nullable(),
  totalCostCents: optionalEuroAmountSchema,
  currency: z.string().length(3).optional(),
  stationName: z.string().max(120).optional(),
  note: z.string().max(500).optional(),
  isFullTank: z.boolean().optional(),
  missedPrevious: z.boolean().optional(),
});

export type CreateFuelEntryInput = z.infer<typeof createFuelEntrySchema>;
