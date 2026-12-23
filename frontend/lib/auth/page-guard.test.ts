import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "@/lib/auth/session-token";

const TOKEN = "a".repeat(64);
let requestHeaders = new Headers();
const findSession = vi.fn();

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders,
  cookies: async () => ({ get: () => ({ value: TOKEN }) }),
}));
// next-intl's ESM build does not resolve "next/server" outside the bundler. It passes the request headers on like this.
vi.mock("next-intl/middleware", () => ({
  default: () => (request: NextRequest) => NextResponse.next({ request: { headers: request.headers } }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { session: { findUnique: findSession } } }));

const { default: proxy } = await import("@/proxy");
const { getUserOrLogin } = await import("@/lib/auth/page-guard");
const { getCurrentUserId } = await import("@/lib/auth/current-user");

/** Sends a request with a well-formed cookie through the proxy, then through the layout's check. */
function visit(path: string, extra: Record<string, string> = {}) {
  const response = proxy(
    new NextRequest(`http://localhost${path}`, {
      headers: { cookie: `${SESSION_COOKIE}=${TOKEN}`, ...extra },
    }),
  );
  // Next.js hands request headers changed by the proxy to the page this way.
  requestHeaders = new Headers();
  response.headers.forEach((value, name) => {
    const prefix = "x-middleware-request-";
    if (name.startsWith(prefix)) requestHeaders.set(name.slice(prefix.length), value);
  });
  return response;
}

const redirectFrom = (path: string) => ({
  digest: `NEXT_REDIRECT;replace;/de/login?sessionExpired=1&from=${encodeURIComponent(path)};307;`,
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  findSession.mockReset().mockResolvedValue(null);
});

describe("a session that no longer exists", () => {
  it.each(["/de", "/de/vehicles/abc", "/de/history?search=%C3%96l"])("goes from %s to the login", async (path) => {
    visit(path);
    await expect(getUserOrLogin("de")).rejects.toMatchObject(redirectFrom(path));
  });

  it.each(["/de/login", "/de/register"])("can open %s, so there is no redirect loop", async (path) => {
    expect(visit(path).headers.get("location")).toBeNull();
    await expect(getUserOrLogin("de")).resolves.toBeNull();
  });

  it("is recognisable for the error boundary, where only the digest arrives in production", async () => {
    await expect(getCurrentUserId()).rejects.toMatchObject({
      message: "UNAUTHORIZED",
      digest: "UNAUTHORIZED",
    });
  });
});

describe("getUserOrLogin", () => {
  it("returns the signed-in user", async () => {
    findSession.mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: "u1", isActive: true },
    });
    visit("/de");
    await expect(getUserOrLogin("de")).resolves.toMatchObject({ id: "u1" });
  });

  it("does not sign anyone out while the database is unavailable", async () => {
    findSession.mockRejectedValue(new Error("disk I/O error"));
    visit("/de");
    await expect(getUserOrLogin("de")).resolves.toBeNull();
  });
});
