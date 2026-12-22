import { beforeEach, describe, expect, it, vi } from "vitest";

const { jar, discoverOidc } = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  discoverOidc: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: (name: string, value: string) => jar.set(name, value) }),
}));
vi.mock("@/lib/auth/oidc", async (original) => ({
  ...(await original<typeof import("@/lib/auth/oidc")>()),
  getOidcConfig: () => ({ issuer: "https://id.example.com", clientId: "id", scopes: "openid" }),
  discoverOidc,
}));

import { GET } from "@/app/api/auth/oidc/start/route";
import { OIDC_NEXT_COOKIE } from "@/lib/auth/oidc-cookies";

function start(params: Record<string, string>) {
  return GET(
    new Request(`https://garage.example.com/api/auth/oidc/start?${new URLSearchParams(params)}`),
  );
}

beforeEach(() => {
  jar.clear();
  discoverOidc.mockResolvedValue({
    authorization_endpoint: "https://id.example.com/authorize",
  });
});

describe("GET /api/auth/oidc/start", () => {
  it("remembers a local target and drops one that leaves the site", async () => {
    await start({ next: "/de/vehicles?tab=1" });
    expect(jar.get(OIDC_NEXT_COOKIE)).toBe("/de/vehicles?tab=1");

    jar.clear();
    await start({ next: "/\\evil.example" });
    expect(jar.has(OIDC_NEXT_COOKIE)).toBe(false);
  });

  it.each([
    ["de", "/de/login"],
    ["/evil.example", "/en/login"],
    ["\\evil.example", "/en/login"],
    ["", "/en/login"],
  ])("stays on this site when discovery fails with locale %j", async (locale, pathname) => {
    discoverOidc.mockRejectedValue(new Error("OIDC_DISCOVERY_FAILED"));

    const location = new URL((await start({ locale })).headers.get("location")!);

    expect(location.origin).toBe("https://garage.example.com");
    expect(location.pathname).toBe(pathname);
  });
});
