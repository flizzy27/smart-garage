import { useState, useTransition } from "react";
import { submitFailure, type SubmitFailure } from "@/lib/forms/submit-failure";

/** For Server Actions behind a plain button: reports a failure instead of losing it. */
export function useActionCall() {
  const [failure, setFailure] = useState<SubmitFailure | null>(null);
  const [pending, startTransition] = useTransition();

  const call = (action: () => Promise<{ ok: boolean } | void>, onSuccess?: () => void) =>
    startTransition(async () => {
      try {
        const result = await action();
        setFailure(result?.ok === false ? "failed" : null);
        if (result?.ok !== false) onSuccess?.();
      } catch (error) {
        setFailure(submitFailure(error));
      }
    });

  return { call, pending, failure, clearFailure: () => setFailure(null) };
}
