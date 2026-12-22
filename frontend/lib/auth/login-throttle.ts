/**
 * Slows down password guessing, per username.
 *
 * In memory on purpose: the app is one process in one container, and a restart
 * costs an attacker more than it gains. There is no permanent lock (anyone on
 * the network could lock the admin out) and no per-IP rule (`X-Forwarded-For`
 * can be forged unless the proxy is known).
 */
const FREE_ATTEMPTS = 5;
const FIRST_WAIT_MS = 10_000;
const MAX_WAIT_MS = 60_000;
const FORGET_AFTER_MS = 15 * 60_000;
export const MAX_TRACKED_NAMES = 10_000;

type Entry = { count: number; lastAt: number };

// Next.js can load a module once per bundle; the counters must be shared.
const store = globalThis as unknown as { loginAttempts?: Map<string, Entry> };
const attempts = (store.loginAttempts ??= new Map());

export class TooManyAttemptsError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("TOO_MANY_ATTEMPTS");
  }
}

// Real names have at most 32 characters; the cut only bounds memory.
const keyOf = (username: string) => username.trim().toLowerCase().slice(0, 64);

function waitAfter(count: number): number {
  if (count < FREE_ATTEMPTS) return 0;
  return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (count - FREE_ATTEMPTS));
}

/**
 * Call before checking a password, whether or not the name exists. Counting
 * first means parallel requests cannot all pass; `clearAttempts` undoes it.
 */
export function countAttempt(username: string, now = Date.now()): void {
  const key = keyOf(username);
  const known = attempts.get(key);
  const entry = known && now - known.lastAt < FORGET_AFTER_MS ? known : { count: 0, lastAt: now };

  const waitMs = entry.lastAt + waitAfter(entry.count) - now;
  if (waitMs > 0) throw new TooManyAttemptsError(Math.ceil(waitMs / 1000));

  if (!known && attempts.size >= MAX_TRACKED_NAMES) makeRoom(now);
  attempts.set(key, { count: entry.count + 1, lastAt: now });
}

export function clearAttempts(username: string): void {
  attempts.delete(keyOf(username));
}

/** Drops expired names, otherwise the least tried one, so a flood of made-up names cannot free a real one. */
function makeRoom(now: number) {
  let least: [string, Entry] | undefined;
  for (const item of attempts) {
    if (now - item[1].lastAt >= FORGET_AFTER_MS) attempts.delete(item[0]);
    else if (!least || item[1].count < least[1].count) least = item;
  }
  if (attempts.size >= MAX_TRACKED_NAMES && least) attempts.delete(least[0]);
}

/** For tests. */
export function resetThrottle(): void {
  attempts.clear();
}
