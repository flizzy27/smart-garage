/**
 * Form dates (fill-up, expense, service, inspection, …) are calendar days,
 * stored as midnight UTC. These helpers keep the day the same everywhere,
 * whatever the time zone of the server or the browser.
 */

/**
 * Today as `YYYY-MM-DD` in the user's time zone (`settings.timezone`), for date
 * inputs. The zone is a parameter so that server and browser render the same.
 */
export function todayIsoDate(timeZone: string, now: Date = new Date()): string {
  const options = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  } catch {
    // The stored zone is free text and may be unknown here.
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  }
  const parts = Object.fromEntries(formatter.formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Shows a stored calendar day. For moments such as `createdAt` use `formatDate`. */
export function formatCalendarDate(
  value: Date | string,
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(value));
}
