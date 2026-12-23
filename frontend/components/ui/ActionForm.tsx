"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useReducer,
  useRef,
  type ComponentPropsWithoutRef,
} from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/Alert";
import { submitFailure, type SubmitFailure } from "@/lib/forms/submit-failure";

type Submission = {
  submit: (formData: FormData) => void;
  failure: SubmitFailure | null;
  /** New object after every successful run, so the form knows when to reset. */
  succeeded: object | null;
  /** The same for runs that did not work. */
  failed: object | null;
  rerender: () => void;
};

function isSuccess(result: unknown) {
  const value = result as { ok?: boolean; success?: boolean } | null;
  return Boolean(value?.ok ?? value?.success);
}

/**
 * `useActionState` for forms that must not lose what was typed: a lost
 * connection or a server error becomes `failure` instead of the error page.
 * Pass the second return value to `<ActionForm form>`.
 */
export function useFormAction<State>(
  action: (previous: State | null, formData: FormData) => Promise<State | null>,
  initialState: State | null,
) {
  const [state, dispatch, pending] = useActionState<
    { result: State | null; failure: SubmitFailure | null },
    FormData
  >(
    async (previous, formData) => {
      try {
        return { result: await action(previous.result, formData), failure: null };
      } catch (error) {
        return { result: initialState, failure: submitFailure(error) };
      }
    },
    { result: initialState, failure: null },
  );
  const [, rerender] = useReducer((count: number) => count + 1, 0);

  const form: Submission = {
    submit: (formData) => startTransition(() => dispatch(formData)),
    failure: state.failure,
    succeeded: isSuccess(state.result) ? state : null,
    failed: state.failure || (state.result && !isSuccess(state.result)) ? state : null,
    rerender,
  };
  return [state.result, form, pending] as const;
}

/** Shown by `ActionForm`; use it directly when there is no form or many. */
export function SubmitFailureAlert({ failure }: { failure: SubmitFailure | null }) {
  const t = useTranslations("actionErrors");
  return failure ? <Alert variant="error">{t(failure)}</Alert> : null;
}

type FormProps = Omit<ComponentPropsWithoutRef<"form">, "action" | "onSubmit">;

/** Keeps its fields when saving fails and clears them when it worked. */
export function ActionForm({
  form,
  hideFailure = false,
  children,
  ...props
}: FormProps & {
  form: Submission;
  /** For rows sharing one submission: show `SubmitFailureAlert` once instead. */
  hideFailure?: boolean;
}) {
  const ref = useRef<HTMLFormElement>(null);

  const { succeeded, failed, rerender } = form;

  useEffect(() => {
    if (!succeeded) return;
    ref.current?.reset();
    // A native reset also moves <select value={…}> back to its first option.
    // Rendering again makes React put the controlled value back.
    rerender();
  }, [succeeded, rerender]);

  useEffect(() => {
    // In long forms the message is far above the button that was pressed.
    if (failed) ref.current?.querySelector("[role=alert]")?.scrollIntoView({ block: "nearest" });
  }, [failed]);

  return (
    <form
      {...props}
      ref={ref}
      // Only used before hydration: without it the browser would send the
      // fields, passwords included, as a query string.
      action={form.submit}
      onSubmit={(event) => {
        // Stops React from running `action`, which empties the form each time.
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        form.submit(new FormData(event.currentTarget, submitter));
      }}
    >
      {form.failure && !hideFailure ? (
        <div className="col-span-full basis-full">
          <SubmitFailureAlert failure={form.failure} />
        </div>
      ) : null}
      {children}
    </form>
  );
}

/** For one-button forms whose Server Action returns nothing. */
export function VoidActionForm({
  action,
  ...props
}: FormProps & { action: (formData: FormData) => Promise<void> }) {
  const [, form] = useFormAction<null>(async (_previous, formData) => {
    await action(formData);
    return null;
  }, null);
  return <ActionForm form={form} {...props} />;
}
