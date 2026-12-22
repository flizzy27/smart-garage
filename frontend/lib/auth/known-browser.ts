import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { UNUSABLE_HASH } from "@/lib/auth/password";
import { sessionCookieOptions } from "@/lib/auth/session";

const KNOWN_BROWSER_COOKIE = "sg_known_browser";
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

type Account = { id: string; passwordHash: string };

/** Keyed with the salted password hash, so changing the password voids the cookie everywhere. */
function sign(account: Account, browserId: string): string {
  return createHmac("sha256", account.passwordHash)
    .update(`known-browser:${account.id}:${browserId}`)
    .digest("hex");
}

/**
 * Marks this browser as one that signed in to the account. It only gets its own
 * counter in the login throttle; it never replaces the password.
 */
export async function rememberBrowser(account: Account): Promise<void> {
  const browserId = randomBytes(16).toString("hex");
  (await cookies()).set(KNOWN_BROWSER_COOKIE, `${browserId}.${sign(account, browserId)}`, {
    ...(await sessionCookieOptions()),
    maxAge: MAX_AGE_SECONDS,
  });
}

/** The ID of this browser if it signed in to the account before, otherwise null. */
export async function knownBrowserId(account: Account | null): Promise<string | null> {
  const value = (await cookies()).get(KNOWN_BROWSER_COOKIE)?.value ?? "";
  const [, browserId, mac] = /^([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(value) ?? [];
  if (!browserId) return null;
  // Computed for unknown names too, so that they take as long as real ones.
  const expected = sign(account ?? { id: "", passwordHash: UNUSABLE_HASH }, browserId);
  const matches = timingSafeEqual(Buffer.from(mac, "hex"), Buffer.from(expected, "hex"));
  return account && matches ? browserId : null;
}
