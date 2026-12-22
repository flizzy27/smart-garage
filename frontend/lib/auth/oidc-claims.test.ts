import { afterEach, describe, expect, it, vi } from "vitest";
import { exchangeCodeForClaims } from "@/lib/auth/oidc";

function idToken(claims: Record<string, unknown>) {
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
}

function exchange(token: Record<string, unknown>, userinfo: Record<string, unknown>) {
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(
      url.endsWith("/token")
        ? { id_token: idToken(token), access_token: "access" }
        : userinfo,
    ),
  );
  return exchangeCodeForClaims({
    discovery: {
      issuer: "https://id.example.com",
      authorization_endpoint: "https://id.example.com/authorize",
      token_endpoint: "https://id.example.com/token",
      userinfo_endpoint: "https://id.example.com/userinfo",
    },
    config: {
      issuer: "https://id.example.com",
      clientId: "id",
      clientSecret: "secret",
      scopes: "openid",
      redirectUri: null,
      allowSignup: true,
      buttonLabel: "SSO",
      verifyIdToken: false,
    },
    code: "code",
    verifier: "verifier",
    redirectUri: "https://garage.example.com/api/auth/oidc/callback",
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("exchangeCodeForClaims", () => {
  it("takes the e-mail and its verified flag from the same source", async () => {
    const claims = await exchange(
      { sub: "1", email_verified: true },
      { sub: "1", email: "alex@example.com", email_verified: false },
    );
    expect(claims.email).toBe("alex@example.com");
    expect(claims.email_verified).toBe(false);
  });

  it("does not borrow the flag when userinfo omits it", async () => {
    const claims = await exchange(
      { sub: "1", email_verified: true },
      { sub: "1", email: "alex@example.com" },
    );
    expect(claims.email_verified).toBeUndefined();
  });
});
