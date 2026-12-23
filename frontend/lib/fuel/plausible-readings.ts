/**
 * Drops mistyped odometer readings: one that is higher or lower than both of
 * its neighbours, while the neighbours themselves fit together. A lasting drop
 * (replaced instrument cluster) is kept. Expects one vehicle, oldest first.
 */
export function plausibleReadings<T extends { odometerKm: number }>(sorted: T[]): T[] {
  const kept: T[] = [];
  sorted.forEach((reading, i) => {
    const previous = kept.at(-1);
    const next = sorted[i + 1];
    const isTypo =
      previous &&
      next &&
      previous.odometerKm <= next.odometerKm &&
      (reading.odometerKm > next.odometerKm || reading.odometerKm < previous.odometerKm);
    if (!isTypo) kept.push(reading);
  });
  return kept;
}
