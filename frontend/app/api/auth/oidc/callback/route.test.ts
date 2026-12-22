import { beforeEach, expect, it, vi } from "vitest";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

const { cookie, loginWithOidcClaims } = vi.hoisted(() => ({
  cookie: { next: "/de" },
  loginWithOidcClaims: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => ({ value: name.endsWith("_next") ? cookie.next : "same" }),
    set: () => undefined,
  }),
}));
vi.mock("@/lib/auth/oidc", async (original) => ({
  ...(await original<typeof import("@/lib/auth/oidc")>()),
  getOidcConfig: () => ({ issuer: "https://id.example.com", allowSignup: true }),
  discoverOidc: async () => ({ issuer: "https://id.example.com" }),
  resolveRedirectUri: () => "https://garage.example.com/api/auth/oidc/callback",
  exchangeCodeForClaims: async () => ({ sub: "1" }),
}));
vi.mock("@/lib/services/oidc", () => ({ loginWithOidcClaims }));

import { GET } from "@/app/api/auth/oidc/callback/route";

async function callback() {
  const response = await GET(
    new Request("https://garage.example.com/api/auth/oidc/callback?code=c&state=same"),
  );
  return new URL(response.headers.get("location")!);
}

beforeEach(() => {
  cookie.next = "/de";
  loginWithOidcClaims.mockResolvedValue({ token: "token" });
});

it("explains an e-mail that cannot be linked instead of a generic failure", async () => {
  loginWithOidcClaims.mockRejectedValue(new Error("OIDC_EMAIL_IN_USE"));

  const location = await callback();

  expect(location.pathname).toBe("/de/login");
  expect(location.searchParams.get("error")).toBe("oidcEmailInUse");
  expect(de.auth.errors).toHaveProperty("oidcEmailInUse");
  expect(en.auth.errors).toHaveProperty("oidcEmailInUse");
});

it("returns to the page the user came from", async () => {
  cookie.next = "/de/vehicles?tab=1";
  expect((await callback()).href).toBe("https://garage.example.com/de/vehicles?tab=1");
});

it("never leaves this site, even with a planted cookie", async () => {
  cookie.next = "/\\evil.example";
  expect((await callback()).href).toBe("https://garage.example.com/en");
});
