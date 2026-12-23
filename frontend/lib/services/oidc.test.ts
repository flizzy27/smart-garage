import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OidcClaims } from "@/lib/auth/oidc";

/** Runs against a real, throwaway SQLite file so the unique constraints apply. */
const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-oidc-"));
const databaseUrl = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

let prisma: typeof import("@/lib/prisma").prisma;
let loginWithOidcClaims: typeof import("@/lib/services/oidc").loginWithOidcClaims;

beforeAll(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe" },
  );
  vi.stubEnv("DATABASE_URL", databaseUrl);
  ({ prisma } = await import("@/lib/prisma"));
  ({ loginWithOidcClaims } = await import("@/lib/services/oidc"));
});

afterAll(async () => {
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} // Windows may still hold the database file
});

beforeEach(async () => {
  await prisma.user.deleteMany();
});

const EMAIL = "alex@example.com";

function createLocalUser(data: { oidcSubject?: string; oidcIssuer?: string; isActive?: boolean } = {}) {
  return prisma.user.create({
    data: { username: "alex", email: EMAIL, passwordHash: "salt:hash", ...data },
  });
}

async function signIn(claims: OidcClaims, allowSignup = true) {
  const { token } = await loginWithOidcClaims(claims, {
    issuer: "https://id.example.com",
    allowSignup,
  });
  const session = await prisma.session.findUniqueOrThrow({
    where: { token },
    include: { user: true },
  });
  return session.user;
}

describe("loginWithOidcClaims", () => {
  it("links an existing account when the provider verified the e-mail", async () => {
    const local = await createLocalUser();

    const user = await signIn({ sub: "sub-1", email: "Alex@Example.com", email_verified: true });

    expect(user.id).toBe(local.id);
    expect(user.oidcSubject).toBe("sub-1");
  });

  it.each([
    ["false", false],
    ["missing", undefined],
    ["a string", "true" as unknown as boolean],
  ])("does not link when email_verified is %s", async (_label, email_verified) => {
    const local = await createLocalUser();

    await expect(signIn({ sub: "sub-1", email: EMAIL, email_verified })).rejects.toThrow(
      "OIDC_EMAIL_IN_USE",
    );

    const after = await prisma.user.findUniqueOrThrow({ where: { id: local.id } });
    expect(after.oidcSubject).toBeNull();
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.user.count()).toBe(1);
  });

  it("never replaces an existing link, even with a verified e-mail", async () => {
    const local = await createLocalUser({ oidcSubject: "sub-1" });

    await expect(
      signIn({ sub: "sub-2", email: EMAIL, email_verified: true }),
    ).rejects.toThrow("OIDC_EMAIL_IN_USE");

    const after = await prisma.user.findUniqueOrThrow({ where: { id: local.id } });
    expect(after.oidcSubject).toBe("sub-1");
    expect(await prisma.session.count()).toBe(0);
  });

  it("keeps signing in linked accounts whatever the e-mail claim says", async () => {
    const local = await createLocalUser({ oidcSubject: "sub-1" });

    expect((await signIn({ sub: "sub-1" }, false)).id).toBe(local.id);
    expect(
      (await signIn({ sub: "sub-1", email: "new@example.com", email_verified: false }, false)).id,
    ).toBe(local.id);
  });

  it("keeps the link when the provider moves to another issuer URL", async () => {
    const local = await createLocalUser({ oidcSubject: "sub-1", oidcIssuer: "https://old.example.com" });

    const user = await signIn({ sub: "sub-1" }, false);

    expect(user.id).toBe(local.id);
    expect(user.oidcIssuer).toBe("https://id.example.com");
  });

  it("keeps a disabled account locked out", async () => {
    await createLocalUser({ isActive: false });

    await expect(
      signIn({ sub: "sub-1", email: EMAIL, email_verified: true }),
    ).rejects.toThrow("ACCOUNT_DISABLED");
  });

  it("does not let an unverified address block its real owner", async () => {
    const first = await signIn({ sub: "sub-1", preferred_username: "first", email: EMAIL });
    expect(first.email).toBe("first@smart-garage.local");

    const owner = await signIn({
      sub: "sub-2",
      preferred_username: "owner",
      email: EMAIL,
      email_verified: true,
    });
    expect(owner.id).not.toBe(first.id);
    expect(owner.email).toBe(EMAIL);
  });
});

it("starts a new account with daily reminders and quiet hours", async () => {
  await signIn({ sub: "brand-new", preferred_username: "newbie" });
  expect(await prisma.userNotificationSettings.findFirst()).toMatchObject({
    minIntervalHours: 24,
    quietHoursEnabled: true,
  });
});
