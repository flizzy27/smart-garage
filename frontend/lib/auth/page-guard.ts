import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/current-user";
import { PROTECTED_PAGE_HEADER } from "@/lib/auth/session-token";

/**
 * For the root layout. The proxy only sees the shape of the cookie; whether the
 * session still exists is decided here, before the page is sent.
 */
export async function getUserOrLogin(locale: string): Promise<CurrentUser | null> {
  let user: CurrentUser | null;
  try {
    user = await getCurrentUser();
  } catch {
    return null; // database unavailable: says nothing about the session
  }
  if (!user && (await headers()).has(PROTECTED_PAGE_HEADER)) {
    redirect(`/${locale}/login?sessionExpired=1`);
  }
  return user;
}
