import type { Money } from "@/lib/costs/money";

export { formatDistance } from "@/lib/regional/distance";

export function formatCurrency(
  amountCents: number,
  currency: string,
  locale: string,
): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    // Whole amounts stay short, all others show both digits: "400 €", "410,50 €".
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    trailingZeroDisplay: "stripIfInteger",
  }).format(amountCents / 100);
}

/** Amounts per currency side by side, e.g. "€100 + $50"; `currency` labels zero. */
export function formatAmounts(
  amounts: Money[],
  currency: string,
  locale: string,
): string {
  const list = amounts.length > 0 ? amounts : [{ currency, cents: 0 }];
  return list.map((m) => formatCurrency(m.cents, m.currency, locale)).join(" + ");
}

export function formatDate(
  date: Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(locale, options).format(date);
}
