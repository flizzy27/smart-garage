import { z } from "zod";

/** Accepts "45.30" and "45,3". Anything else is refused, never guessed at. */
const AMOUNT = /^\d+([.,]\d+)?$/;

/** Form field in euros → stored as integer cents (optional). */
export const optionalEuroAmountSchema = z
  .union([z.string(), z.number()])
  .optional()
  .nullable()
  .transform((value, ctx) => {
    const raw = String(value ?? "").trim();
    if (raw === "") return undefined;
    if (!AMOUNT.test(raw)) {
      ctx.addIssue({ code: "custom", message: "Invalid amount" });
      return z.NEVER;
    }
    return Math.round(Number(raw.replace(",", ".")) * 100);
  });
