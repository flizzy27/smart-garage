import { expect, it, vi } from "vitest";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => ({ value: name.endsWith("_next") ? "/de" : "same" }),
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
vi.mock("@/lib/services/oidc", () => ({
  loginWithOidcClaims: async () => {
    throw new Error("OIDC_EMAIL_IN_USE");
  },
}));

import { GET } from "@/app/api/auth/oidc/callback/route";

it("explains an e-mail that cannot be linked instead of a generic failure", async () => {
  const response = await GET(
    new Request("https://garage.example.com/api/auth/oidc/callback?code=c&state=same"),
  );
  const location = new URL(response.headers.get("location")!);

  expect(location.pathname).toBe("/de/login");
  expect(location.searchParams.get("error")).toBe("oidcEmailInUse");
  expect(de.auth.errors).toHaveProperty("oidcEmailInUse");
  expect(en.auth.errors).toHaveProperty("oidcEmailInUse");
});
