import { unstable_rethrow } from "next/navigation";

export type SubmitFailure = "offline" | "failed";

/** Classifies what a Server Action call threw in the browser. */
export function submitFailure(error: unknown): SubmitFailure {
  unstable_rethrow(error);
  // `app/[locale]/error.tsx` signs the user out and opens the login page.
  if ((error as { digest?: unknown } | null)?.digest === "UNAUTHORIZED") throw error;
  // `fetch` rejects with a TypeError when the server cannot be reached.
  return error instanceof TypeError ? "offline" : "failed";
}
