import type { InspectionType, InsuranceCoverageType } from "@prisma/client";

const DAY_MS = 86_400_000;

type VehicleName = { id: string; make: string | null; model: string | null; licensePlate: string | null };
type Delivery = { dueAt: Date; sentAt: Date };

export type Deadline = {
  kind: InspectionType | "INSURANCE";
  /** Id of the inspection or the insurance policy. */
  id: string;
  vehicle: VehicleName;
  provider: string | null;
  autoRenew: boolean;
  /** Calendar day, stored as midnight UTC. */
  dueAt: Date;
  /** Negative once the day has passed. */
  daysLeft: number;
  reminderWeeksBefore: number;
  /** Last reminder about exactly this date. */
  lastSentAt: Date | null;
};

type InspectionRow = {
  id: string;
  type: InspectionType;
  nextDueAt: Date;
  reminderWeeksBefore: number;
  vehicle: VehicleName;
  reminderDeliveries: Delivery[];
};

type PolicyRow = {
  id: string;
  vehicleId: string;
  provider: string;
  coverageType: InsuranceCoverageType;
  startDate: Date;
  endDate: Date;
  autoRenew: boolean;
  reminderWeeksBefore: number;
  vehicle: VehicleName;
  reminderDeliveries: Delivery[];
};

/** `today` is a calendar day as `YYYY-MM-DD`, see `todayIsoDate`. */
export function daysUntil(dueAt: Date, today: string): number {
  return Math.floor(dueAt.getTime() / DAY_MS) - Date.parse(today) / DAY_MS;
}

/** A policy that renews itself runs on, so its end moves to the next anniversary. */
export function nextRenewal(endDate: Date, today: string): Date {
  let renewal = endDate;
  for (let years = 1; daysUntil(renewal, today) < 0; years++) {
    renewal = new Date(endDate);
    renewal.setUTCFullYear(endDate.getUTCFullYear() + years);
    // 29 February does not exist every year; stay in February.
    if (renewal.getUTCMonth() !== endDate.getUTCMonth()) renewal.setUTCDate(0);
  }
  return renewal;
}

function lastSentFor(deliveries: Delivery[], dueAt: Date): Date | null {
  const delivery = deliveries.find((row) => row.dueAt.getTime() === dueAt.getTime());
  return delivery?.sentAt ?? null;
}

/** Only the newest policy per vehicle and kind of cover; it replaced the others. */
function currentPolicies(policies: PolicyRow[]): PolicyRow[] {
  const current = new Map<string, PolicyRow>();
  for (const policy of policies) {
    const key = `${policy.vehicleId} ${policy.coverageType}`;
    const other = current.get(key);
    if (
      !other ||
      policy.startDate > other.startDate ||
      (policy.startDate.getTime() === other.startDate.getTime() && policy.endDate > other.endDate)
    ) {
      current.set(key, policy);
    }
  }
  return [...current.values()];
}

/** Every inspection and insurance date, most urgent first. */
export function toDeadlines(
  inspections: InspectionRow[],
  policies: PolicyRow[],
  today: string,
): Deadline[] {
  const deadlines = [
    ...inspections.map((row) => ({
      kind: row.type,
      id: row.id,
      vehicle: row.vehicle,
      provider: null,
      autoRenew: false,
      dueAt: row.nextDueAt,
      reminderWeeksBefore: row.reminderWeeksBefore,
      deliveries: row.reminderDeliveries,
    })),
    ...currentPolicies(policies).map((row) => ({
      kind: "INSURANCE" as const,
      id: row.id,
      vehicle: row.vehicle,
      provider: row.provider,
      autoRenew: row.autoRenew,
      dueAt: row.autoRenew ? nextRenewal(row.endDate, today) : row.endDate,
      reminderWeeksBefore: row.reminderWeeksBefore,
      deliveries: row.reminderDeliveries,
    })),
  ];
  return deadlines
    .map(({ deliveries, ...deadline }) => ({
      ...deadline,
      daysLeft: daysUntil(deadline.dueAt, today),
      lastSentAt: lastSentFor(deliveries, deadline.dueAt),
    }))
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

export function isWithinReminderPeriod(deadline: Deadline): boolean {
  return deadline.daysLeft <= deadline.reminderWeeksBefore * 7;
}

/**
 * Hours that must pass before the next reminder about the same date: weekly at
 * first, then as often as the user wants, but at most daily.
 */
export function reminderIntervalHours(deadline: Deadline, minIntervalHours: number): number {
  return deadline.daysLeft > 7 ? 7 * 24 : Math.max(24, minIntervalHours);
}
