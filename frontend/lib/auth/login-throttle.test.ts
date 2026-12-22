import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAttempts,
  countAttempt,
  MAX_TRACKED_NAMES,
  resetThrottle,
  TooManyAttemptsError,
} from "@/lib/auth/login-throttle";

const START = 1_000_000;

/** Seconds to wait, or null when the attempt is let through. */
function attempt(name: string, atSeconds: number): number | null {
  try {
    countAttempt(name, START + atSeconds * 1000);
    return null;
  } catch (error) {
    if (error instanceof TooManyAttemptsError) return error.retryAfterSeconds;
    throw error;
  }
}

function fail(name: string, times: number, atSeconds = 0) {
  for (let i = 0; i < times; i += 1) expect(attempt(name, atSeconds)).toBeNull();
}

beforeEach(() => resetThrottle());

describe("countAttempt", () => {
  it("lets five attempts through and makes the sixth wait", () => {
    fail("alex", 5);
    expect(attempt("alex", 0)).toBe(10);
    expect(attempt("alex", 9.5)).toBe(1);
    expect(attempt("alex", 10)).toBeNull();
  });

  it("waits longer each time, up to 60 seconds", () => {
    fail("alex", 5);
    let now = 0;
    for (const wait of [10, 20, 40, 60, 60, 60]) {
      expect(attempt("alex", now)).toBe(wait);
      now += wait;
      expect(attempt("alex", now)).toBeNull();
    }
  });

  it("does not extend the wait for attempts that were turned away", () => {
    fail("alex", 5);
    for (let i = 0; i < 50; i += 1) expect(attempt("alex", 5)).toBe(5);
    expect(attempt("alex", 10)).toBeNull();
  });

  it("counts per name, ignoring case and surrounding spaces", () => {
    fail(" Alex ", 5);
    expect(attempt("alex", 0)).toBe(10);
    expect(attempt("sam", 0)).toBeNull();
  });

  it("starts over after a successful sign-in", () => {
    fail("alex", 5);
    clearAttempts("ALEX");
    fail("alex", 5);
    expect(attempt("alex", 0)).toBe(10);
  });

  it("forgets a name after 15 quiet minutes", () => {
    fail("alex", 5);
    expect(attempt("alex", 15 * 60)).toBeNull();
    fail("alex", 4, 15 * 60);
    expect(attempt("alex", 15 * 60)).toBe(10);
  });

  it("stays bounded without dropping the name under attack", () => {
    fail("alex", 5);
    for (let i = 0; i < MAX_TRACKED_NAMES + 50; i += 1) attempt(`name-${i}`, 1);
    expect(attempt("alex", 1)).toBe(9);
    // The oldest single attempt made room, so it is new again.
    fail("name-0", 5, 1);
  });
});
