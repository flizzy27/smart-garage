/** Amounts in different currencies are listed side by side, never converted. */
export type Money = { currency: string; cents: number };

/** Sums per currency: `preferred` first, then by amount. */
export function sumByCurrency(amounts: Money[], preferred?: string): Money[] {
  const totals = new Map<string, number>();
  for (const { currency, cents } of amounts) {
    totals.set(currency, (totals.get(currency) ?? 0) + cents);
  }
  return [...totals]
    .map(([currency, cents]) => ({ currency, cents }))
    .sort(
      (a, b) =>
        Number(b.currency === preferred) - Number(a.currency === preferred) || b.cents - a.cents,
    );
}
