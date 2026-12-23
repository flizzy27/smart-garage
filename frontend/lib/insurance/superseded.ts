type PolicyPeriod = { vehicleId: string; startDate: Date; endDate: Date };

/**
 * A policy is superseded once another one for the same vehicle starts on or
 * after its stored end, even if that start is still ahead. Superseded policies
 * do not renew, remind or cost anything after their end. Policies that overlap
 * (two insurers, or a change without a corrected end) all stay in force.
 */
export function isSupersededPolicy(policy: PolicyPeriod, all: PolicyPeriod[]): boolean {
  return all.some(
    (other) =>
      other.vehicleId === policy.vehicleId &&
      other.startDate >= policy.endDate &&
      // Two one-day policies on the same day must not cancel each other out.
      other.startDate > policy.startDate,
  );
}
