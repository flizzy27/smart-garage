import { createHash } from "crypto";

/**
 * Slows down password guessing.
 *
 * In memory on purpose: the app is one process in one container, and a restart
 * costs an attacker more than it gains. There is no permanent lock (anyone on
 * the network could lock the admin out) and no per-IP rule (`X-Forwarded-For`
 * can be forged unless the proxy is known).
 *
 * Each scope has 65,536 slots, picked by hash. Nothing is ever evicted, so a
 * flood of made-up names cannot reset a real one; in return two names may
 * rarely share a slot. Scopes are separate so that such a flood cannot slow
 * down known browsers or password changes either.
 */
const FREE_ATTEMPTS = 5;
const FIRST_WAIT_MS = 10_000;
const MAX_WAIT_MS = 60_000;
const FORGET_AFTER_MS = 15 * 60_000;

/** What is counted: a login name, one known browser of a user, or a user changing the password. */
export type ThrottleScope = "name" | "browser" | "password";

/** `owner` is the only key counted in this slot, or null once there were several. */
type Slot = { count: number; lastAt: number; owner: string | null };

// Next.js can load a module once per bundle; the counters must be shared.
const store = globalThis as unknown as { loginAttempts?: Map<string, Slot> };
const slots = (store.loginAttempts ??= new Map());

export class TooManyAttemptsError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("TOO_MANY_ATTEMPTS");
  }
}

function locate(scope: ThrottleScope, key: string) {
  const owner = createHash("sha256").update(key).digest("hex");
  return { owner, slotId: `${scope}:${owner.slice(0, 4)}` };
}

function waitAfter(count: number): number {
  if (count < FREE_ATTEMPTS) return 0;
  return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (count - FREE_ATTEMPTS));
}

/**
 * Call before checking a password, whether or not the name exists. Counting
 * first means parallel requests cannot all pass; `clearAttempts` undoes it.
 */
export function countAttempt(scope: ThrottleScope, key: string, now = Date.now()): void {
  const { owner, slotId } = locate(scope, key);
  const known = slots.get(slotId);
  const slot = known && now - known.lastAt < FORGET_AFTER_MS ? known : { count: 0, lastAt: now, owner };

  const waitMs = slot.lastAt + waitAfter(slot.count) - now;
  if (waitMs > 0) throw new TooManyAttemptsError(Math.ceil(waitMs / 1000));

  slots.set(slotId, {
    count: slot.count + 1,
    lastAt: now,
    owner: slot.owner === owner ? owner : null,
  });
}

/** Call after a correct password. In a shared slot only this attempt is taken back. */
export function clearAttempts(scope: ThrottleScope, key: string): void {
  const { owner, slotId } = locate(scope, key);
  const slot = slots.get(slotId);
  if (!slot) return;
  if (slot.owner === owner) slots.delete(slotId);
  else slot.count = Math.max(0, slot.count - 1);
}

/** For tests. */
export function resetThrottle(): void {
  slots.clear();
}
