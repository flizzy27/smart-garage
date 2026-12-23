import type { NotificationSettingsRecord } from "@/lib/repositories/notifications";

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

function parseTime(value: string | null | undefined): { hours: number; minutes: number } | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
}

const MINUTES_PER_DAY = 24 * 60;

/** Local wall clock: the calendar day as a running number, and the minute in it. */
function getZonedParts(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    day: Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000,
    minutesOfDay: parts.hour * 60 + parts.minute,
  };
}

function minutesFromTime(time: { hours: number; minutes: number }) {
  return time.hours * 60 + time.minutes;
}

function isWithinRange(minutes: number, start: number, end: number) {
  if (start === end) return false;
  if (start < end) {
    return minutes >= start && minutes < end;
  }
  return minutes >= start || minutes < end;
}

export function isQuietHoursActive(
  settings: Pick<
    NotificationSettingsRecord,
    "quietHoursEnabled" | "quietHoursStart" | "quietHoursEnd" | "timezone"
  >,
  at: Date = new Date(),
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const start = parseTime(settings.quietHoursStart);
  const end = parseTime(settings.quietHoursEnd);
  if (!start || !end) return false;
  const { minutesOfDay } = getZonedParts(at, settings.timezone);
  return isWithinRange(minutesOfDay, minutesFromTime(start), minutesFromTime(end));
}

type ScheduleSettings = Pick<
  NotificationSettingsRecord,
  | "deliveryImmediate"
  | "deliveryScheduled"
  | "scheduledTime"
  | "scheduledDays"
  | "quietHoursEnabled"
  | "quietHoursStart"
  | "quietHoursEnd"
  | "timezone"
>;

/** How long a reminder may still go out when the container was down or sending failed. */
const CATCH_UP_MINUTES = 4 * 60;

/** The latest time the chosen hour came round, whatever the weekday. */
function lastOccurrence(settings: ScheduleSettings, at: Date) {
  const scheduledTime = parseTime(settings.scheduledTime);
  if (!scheduledTime) return null;
  const { day, minutesOfDay } = getZonedParts(at, settings.timezone);
  const target = minutesFromTime(scheduledTime);
  return minutesOfDay >= target
    ? { day, target, minutesSince: minutesOfDay - target }
    : { day: day - 1, target, minutesSince: minutesOfDay - target + MINUTES_PER_DAY };
}

function isScheduledWindowOpen(
  settings: ScheduleSettings,
  at: Date = new Date(),
): boolean {
  const occurrence = lastOccurrence(settings, at);
  if (!occurrence) return false;

  const allowedDays = (settings.scheduledDays ?? WEEKDAYS.join(","))
    .split(",")
    .map((day) => day.trim().toUpperCase());
  // Day 0 is 1 January 1970, a Thursday.
  if (!allowedDays.includes(WEEKDAYS[(occurrence.day + 4) % 7])) return false;

  // A time inside the quiet hours is delivered as soon as they end.
  const quietStart = parseTime(settings.quietHoursStart);
  const quietEnd = parseTime(settings.quietHoursEnd);
  const isQuietTime =
    settings.quietHoursEnabled &&
    quietStart != null &&
    quietEnd != null &&
    isWithinRange(
      occurrence.target,
      minutesFromTime(quietStart),
      minutesFromTime(quietEnd),
    );
  const opensAfter = isQuietTime
    ? (minutesFromTime(quietEnd) - occurrence.target + MINUTES_PER_DAY) % MINUTES_PER_DAY
    : 0;

  return (
    occurrence.minutesSince >= opensAfter &&
    occurrence.minutesSince < opensAfter + CATCH_UP_MINUTES
  );
}

/** With a delivery window, only the window counts. */
export function canDeliverNow(
  settings: ScheduleSettings,
  at: Date = new Date(),
): boolean {
  if (isQuietHoursActive(settings, at)) return false;
  if (settings.deliveryScheduled) return isScheduledWindowOpen(settings, at);
  return settings.deliveryImmediate;
}

export function minIntervalElapsed(
  settings: ScheduleSettings,
  lastSent: Date | null | undefined,
  minIntervalHours: number,
  at: Date = new Date(),
): boolean {
  if (!lastSent) return true;

  if (settings.deliveryScheduled) {
    // Count delivery days, not hours: a late reminder or a clock change must
    // not push the next one out of its window. At most one per day.
    const current = lastOccurrence(settings, at);
    const previous = lastOccurrence(settings, lastSent);
    if (!current || !previous) return false;
    return current.day - previous.day >= Math.max(1, Math.ceil(minIntervalHours / 24));
  }

  return at.getTime() - lastSent.getTime() >= minIntervalHours * 60 * 60 * 1000;
}

const DEADLINES_FROM = 9 * 60;

/**
 * Whether the quiet hours leave time for deadlines after 09:00: 15 minutes in a
 * row, so that at least one run of the worker falls into them.
 */
function hasTimeAfterNine(settings: ScheduleSettings): boolean {
  const start = parseTime(settings.quietHoursStart);
  const end = parseTime(settings.quietHoursEnd);
  if (!settings.quietHoursEnabled || !start || !end) return true;
  let free = 0;
  let longest = 0;
  for (let minute = DEADLINES_FROM; minute < MINUTES_PER_DAY; minute++) {
    free = isWithinRange(minute, minutesFromTime(start), minutesFromTime(end)) ? 0 : free + 1;
    longest = Math.max(longest, free);
  }
  return longest >= 15;
}

/**
 * Deadlines fall due at midnight. With immediate delivery they wait until 09:00,
 * so that they arrive together and not at night.
 */
export function canDeliverDeadlinesNow(
  settings: ScheduleSettings,
  at: Date = new Date(),
): boolean {
  if (!canDeliverNow(settings, at)) return false;
  if (settings.deliveryScheduled) return true;
  return (
    getZonedParts(at, settings.timezone).minutesOfDay >= DEADLINES_FROM ||
    !hasTimeAfterNine(settings)
  );
}

/** Like `minIntervalElapsed`, but immediate delivery counts calendar days as well. */
export function deadlineIntervalElapsed(
  settings: ScheduleSettings,
  lastSent: Date | null,
  minIntervalHours: number,
  at: Date = new Date(),
): boolean {
  if (!lastSent) return true;
  if (settings.deliveryScheduled) return minIntervalElapsed(settings, lastSent, minIntervalHours, at);
  const days =
    getZonedParts(at, settings.timezone).day - getZonedParts(lastSent, settings.timezone).day;
  return days >= Math.ceil(minIntervalHours / 24);
}
