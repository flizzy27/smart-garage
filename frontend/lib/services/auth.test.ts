import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** One browser: the cookie jar Next.js would hand to the current request. */
type Jar = Map<string, { value: string; expires?: Date; maxAge?: number }>;
let jar: Jar = new Map();

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => jar.get(name),
    set: (name: string, value: string, options?: { expires?: Date; maxAge?: number }) =>
      jar.set(name, { value, ...options }),
    delete: ({ name }: { name: string }) => jar.delete(name),
  }),
}));

const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-auth-"));
const databaseUrl = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

let prisma: typeof import("@/lib/prisma").prisma;
let auth: typeof import("@/lib/services/auth");
let getCurrentUser: typeof import("@/lib/auth/current-user").getCurrentUser;
let hashPassword: typeof import("@/lib/auth/password").hashPassword;
let resetThrottle: typeof import("@/lib/auth/login-throttle").resetThrottle;

beforeAll(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe" },
  );
  vi.stubEnv("DATABASE_URL", databaseUrl);
  ({ prisma } = await import("@/lib/prisma"));
  auth = await import("@/lib/services/auth");
  ({ getCurrentUser } = await import("@/lib/auth/current-user"));
  ({ hashPassword } = await import("@/lib/auth/password"));
  ({ resetThrottle } = await import("@/lib/auth/login-throttle"));
});

afterAll(async () => {
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} // Windows may still hold the database file
});

const OLD = "old-password";
const NEW = "new-password";

beforeEach(async () => {
  resetThrottle();
  jar = new Map();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await prisma.user.deleteMany();
});

async function createUser(username = "alex", data: { role?: "ADMIN" | "USER"; isActive?: boolean } = {}) {
  return prisma.user.create({
    data: { username, email: `${username}@example.test`, passwordHash: await hashPassword(OLD), ...data },
  });
}

/** Signs in with a fresh browser and leaves that browser selected. */
async function signIn(username = "alex", password = OLD, rememberMe = false) {
  jar = new Map();
  await auth.loginUser({ username, password, rememberMe });
  return jar;
}

const change = (currentPassword = OLD, newPassword = NEW, repeatPassword = newPassword) =>
  auth.changePassword({ currentPassword, newPassword, repeatPassword });

const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: Error) => error.message,
  );

describe("loginUser", () => {
  it("answers wrong, unknown and disabled names alike, and then makes them wait", async () => {
    await createUser("alex");
    await createUser("off", { isActive: false });

    for (const username of ["alex", "nobody", "off"]) {
      // The disabled account even gets the right password.
      const password = username === "off" ? OLD : "wrong-password";
      const seen = [];
      for (let i = 0; i < 6; i += 1) {
        seen.push(await outcome(auth.loginUser({ username, password })));
      }
      expect(seen).toEqual([...Array(5).fill("INVALID_CREDENTIALS"), "TOO_MANY_ATTEMPTS"]);
    }
  });

  it("does not let parallel guesses slip past the limit", async () => {
    await createUser();
    const results = await Promise.all(
      Array.from({ length: 30 }, () =>
        outcome(auth.loginUser({ username: "alex", password: "wrong-password" })),
      ),
    );
    expect(results.filter((r) => r === "INVALID_CREDENTIALS")).toHaveLength(5);
    expect(results.filter((r) => r === "TOO_MANY_ATTEMPTS")).toHaveLength(25);
  });

  it("counts every spelling of a name together", async () => {
    await createUser();
    for (const username of ["alex", "ALEX", " Alex ", "aLeX", "alex "]) {
      await outcome(auth.loginUser({ username, password: "wrong-password" }));
    }
    expect(await outcome(auth.loginUser({ username: "alex", password: OLD }))).toBe("TOO_MANY_ATTEMPTS");
  });

  it("starts counting again after a successful sign-in", async () => {
    await createUser();
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < 4; i += 1) {
        expect(await outcome(auth.loginUser({ username: "alex", password: "wrong-password" }))).toBe(
          "INVALID_CREDENTIALS",
        );
      }
      await signIn();
    }
    expect((await getCurrentUser())?.username).toBe("alex");
  });
});

/** Someone else guesses until the name has to wait. */
async function exhaustLogin(username = "alex") {
  jar = new Map();
  for (let i = 0; i < 5; i += 1) await outcome(auth.loginUser({ username, password: "wrong-password" }));
  expect(await outcome(auth.loginUser({ username, password: OLD }))).toBe("TOO_MANY_ATTEMPTS");
}

/** Signs in from a browser that only has this known-browser cookie. */
async function signInKnown(cookie: string, username = "alex", password = OLD) {
  jar = new Map([["sg_known_browser", { value: cookie }]]);
  return outcome(auth.loginUser({ username, password }));
}

describe("a browser that signed in before", () => {
  it("gets in while someone else keeps guessing, but has the same limit itself", async () => {
    await createUser();
    await signIn();
    const cookie = jar.get("sg_known_browser")!;
    expect(cookie.maxAge).toBe(365 * 24 * 60 * 60);
    await auth.logoutUser();
    expect(jar.get("sg_known_browser")).toEqual(cookie);

    await exhaustLogin();
    expect(await signInKnown(cookie.value)).toBe("ok");
    expect(await outcome(signIn())).toBe("TOO_MANY_ATTEMPTS");

    for (let i = 0; i < 5; i += 1) {
      expect(await signInKnown(cookie.value, "alex", "wrong-password")).toBe("INVALID_CREDENTIALS");
    }
    expect(await signInKnown(cookie.value)).toBe("TOO_MANY_ATTEMPTS");
  });

  it("is known after registering as well", async () => {
    await auth.registerUser({ username: "alex", password: OLD });
    const { value } = jar.get("sg_known_browser")!;
    await exhaustLogin();
    expect(await signInKnown(value)).toBe("ok");
  });

  it("stays known through its own password change, all others do not", async () => {
    await createUser();
    const other = (await signIn()).get("sg_known_browser")!.value;
    await signIn();
    await change();
    const mine = jar.get("sg_known_browser")!.value;

    await exhaustLogin();
    expect(await signInKnown(other, "alex", NEW)).toBe("TOO_MANY_ATTEMPTS");
    expect(await signInKnown(mine, "alex", NEW)).toBe("ok");
  });

  it("does not accept a made-up cookie or that of another user", async () => {
    await createUser("alex");
    await createUser("sam");
    const own = (await signIn("alex")).get("sg_known_browser")!.value;
    const sam = (await signIn("sam")).get("sg_known_browser")!.value;
    await exhaustLogin("alex");

    const [id, mac] = own.split(".");
    for (const cookie of [sam, `${"0".repeat(32)}.${mac}`, `${id}.${"0".repeat(64)}`, id, `${id}.`, `${own}0`, "", "é.é"]) {
      expect(await signInKnown(cookie)).toBe("TOO_MANY_ATTEMPTS");
    }
    expect(await signInKnown(own)).toBe("ok");
  });

  it("does not reveal whether a name exists or is disabled", async () => {
    await createUser("sam");
    await createUser("off", { isActive: false });
    const sam = (await signIn("sam")).get("sg_known_browser")!.value;
    for (const username of ["off", "nobody"]) {
      const seen = [];
      for (let i = 0; i < 6; i += 1) seen.push(await signInKnown(sam, username));
      expect(seen).toEqual([...Array(5).fill("INVALID_CREDENTIALS"), "TOO_MANY_ATTEMPTS"]);
    }
  });
});

describe("changePassword", () => {
  it("signs out every other session and swaps the token of this one", async () => {
    await createUser();
    const other = await signIn();
    const mine = await signIn();
    const oldToken = { ...mine.get("sg_session")! };

    await change();

    expect((await getCurrentUser())?.username).toBe("alex");
    expect(mine.get("sg_session")!.value).not.toBe(oldToken.value);
    jar = other;
    expect(await getCurrentUser()).toBeNull();
    jar = new Map([["sg_session", oldToken]]);
    expect(await getCurrentUser()).toBeNull();

    expect(await outcome(signIn("alex", OLD))).toBe("INVALID_CREDENTIALS");
    expect(await outcome(signIn("alex", NEW))).toBe("ok");
  });

  it.each([true, false])("keeps 'stay signed in' (%s)", async (remember) => {
    await createUser();
    await signIn("alex", OLD, remember);
    await change();

    const hours = ((await prisma.session.findFirstOrThrow()).expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours > 12).toBe(remember);
    expect(Boolean(jar.get("sg_session")!.expires)).toBe(remember);
  });

  it("leaves everything alone when the input is wrong", async () => {
    await createUser();
    await signIn();
    await signIn();

    expect(await outcome(change("wrong-password"))).toBe("INVALID_CREDENTIALS");
    expect(await outcome(change(OLD, "short"))).toBe("PASSWORD_TOO_SHORT");
    expect(await outcome(change(OLD, NEW, "something-else"))).toBe("PASSWORD_MISMATCH");
    expect(await prisma.session.count()).toBe(2);
    expect(await outcome(signIn())).toBe("ok");
  });

  it("has its own limit, independent of the login form", async () => {
    await createUser();
    const mine = await signIn();
    await exhaustLogin();
    jar = mine;
    expect(await outcome(change("wrong-password"))).toBe("INVALID_CREDENTIALS");
    expect(await outcome(change())).toBe("ok");

    for (let i = 0; i < 5; i += 1) await outcome(change("wrong-password"));
    expect(await outcome(change(NEW, OLD))).toBe("TOO_MANY_ATTEMPTS");
  });

  it("needs a session", async () => {
    await createUser();
    expect(await outcome(change())).toBe("UNAUTHORIZED");
    expect(await outcome(auth.signOutOtherSessions())).toBe("UNAUTHORIZED");
    expect(await outcome(auth.getAccountSecurity())).toBe("UNAUTHORIZED");
  });

  it("leaves no session behind for a login with the old password that runs in parallel", async () => {
    await createUser();
    for (let round = 0; round < 5; round += 1) {
      const [from, to] = round % 2 ? [NEW, OLD] : [OLD, NEW];
      await signIn("alex", from);
      await Promise.all([
        change(from, to),
        ...Array.from({ length: 3 }, () => outcome(auth.loginUser({ username: "alex", password: from }))),
      ]);
      // Exactly the session the change created: a late login must not add one.
      expect(await prisma.session.count()).toBe(1);
      resetThrottle();
    }
  });
});

describe("signOutOtherSessions", () => {
  it("counts and ends only this user's other sessions", async () => {
    await createUser("alex");
    await createUser("sam");
    const sam = await signIn("sam");
    const other = await signIn("alex");
    await signIn("alex");
    const mine = jar;
    const { id } = (await getCurrentUser())!;
    await prisma.session.create({ data: { userId: id, token: "expired", expiresAt: new Date(0) } });

    expect(await auth.getAccountSecurity()).toEqual({ otherSessions: 1, hasSso: false });
    await auth.signOutOtherSessions();
    expect(await auth.getAccountSecurity()).toEqual({ otherSessions: 0, hasSso: false });

    jar = other;
    expect(await getCurrentUser()).toBeNull();
    jar = sam;
    expect((await getCurrentUser())?.username).toBe("sam");
    jar = mine;
    expect((await getCurrentUser())?.username).toBe("alex");
  });
});

describe("setUserActive", () => {
  it("ends the sessions of a deactivated user for good", async () => {
    const alex = await createUser("alex");
    await signIn("alex");

    await auth.setUserActive(alex.id, false);
    expect(await prisma.session.count()).toBe(0);
    await auth.setUserActive(alex.id, true);
    expect(await getCurrentUser()).toBeNull();
  });

  it("keeps the last active admin", async () => {
    const boss = await createUser("boss", { role: "ADMIN" });
    await createUser("retired", { role: "ADMIN", isActive: false });
    await signIn("boss");

    expect(await outcome(auth.setUserActive(boss.id, false))).toBe("LAST_ADMIN");
    expect((await getCurrentUser())?.username).toBe("boss");
  });

  it("keeps one admin when two deactivate each other at the same time", async () => {
    const one = await createUser("one", { role: "ADMIN" });
    const two = await createUser("two", { role: "ADMIN" });

    const results = await Promise.all([
      outcome(auth.setUserActive(one.id, false)),
      outcome(auth.setUserActive(two.id, false)),
    ]);
    expect(results.sort()).toEqual(["LAST_ADMIN", "ok"]);
    expect(await prisma.user.count({ where: { isActive: true } })).toBe(1);
  });
});

describe("new accounts", () => {
  it("start with daily reminders and quiet hours", async () => {
    await auth.registerUser({ username: "first", password: OLD });
    await signIn("first");
    await auth.createUserByAdmin({ username: "second", password: OLD });
    const settings = await prisma.userNotificationSettings.findMany({
      select: { minIntervalHours: true, quietHoursEnabled: true },
    });
    const expected = { minIntervalHours: 24, quietHoursEnabled: true };
    expect(settings).toEqual([expected, expected]);
  });
});
