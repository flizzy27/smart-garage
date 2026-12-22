import { createHash } from "crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAttempts,
  countAttempt,
  resetThrottle,
  TooManyAttemptsError,
} from "@/lib/auth/login-throttle";

const START = 1_000_000;

/** Seconds to wait, or null when the attempt is let through. */
function attempt(name: string, atSeconds: number): number | null {
  try {
    countAttempt("name", name, START + atSeconds * 1000);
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

  it("counts each key on its own", () => {
    fail("alex", 5);
    expect(attempt("alex", 0)).toBe(10);
    expect(attempt("sam", 0)).toBeNull();
  });

  it("starts over after a successful sign-in", () => {
    fail("alex", 5);
    clearAttempts("name", "alex");
    fail("alex", 5);
    expect(attempt("alex", 0)).toBe(10);
  });

  it("forgets a name after 15 quiet minutes", () => {
    fail("alex", 5);
    expect(attempt("alex", 15 * 60)).toBeNull();
    fail("alex", 4, 15 * 60);
    expect(attempt("alex", 15 * 60)).toBe(10);
  });

  it("cannot be reset by flooding it with made-up names", () => {
    for (let round = 0, now = 0; round < 6; round += 1, now += 10) {
      for (let i = 0; i < 10_000; i += 1) attempt(`name-${i}`, now);
    }

    let guesses = 0;
    for (let i = 0; i < 50; i += 1) {
      for (let j = 0; j < 5; j += 1) if (attempt("alex", 60) === null) guesses += 1;
      attempt(`fresh-${i}`, 60);
    }
    expect(guesses).toBeLessThanOrEqual(5);
  });

  it("cannot be reset by signing in under another name that shares the counter", () => {
    const slot = (name: string) => createHash("sha256").update(name).digest("hex").slice(0, 4);
    let number = 0;
    while (slot(`own-${number}`) !== slot("alex")) number += 1;
    const own = `own-${number}`;

    fail("alex", 5);
    expect(attempt(own, 0)).toBe(10);
    expect(attempt(own, 10)).toBeNull();
    clearAttempts("name", own);
    expect(attempt("alex", 10)).toBe(10);
  });
});
