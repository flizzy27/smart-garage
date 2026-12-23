import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { submitFailure } from "@/lib/forms/submit-failure";

const root = path.join(__dirname, "../..");
const sources = ["components", "app"].flatMap((dir) =>
  readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.endsWith("ActionForm.tsx"))
    .map((file) => [path.join(dir, file), readFileSync(path.join(root, dir, file), "utf8")]),
);

describe("forms", () => {
  // React empties a <form action={fn}> after every run, even a failed one, and
  // a lost connection ends on the error page.
  it("submit through ActionForm", () => {
    const offenders = sources
      .filter(([, source]) => /<form\b[^>]*\baction=\{/.test(source) || /\buseActionState\b/.test(source))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });
});

describe("submitFailure", () => {
  it("recognises a lost connection", () => {
    expect(submitFailure(new TypeError("Failed to fetch"))).toBe("offline");
  });

  it("keeps the form for any other server failure", () => {
    expect(submitFailure(Object.assign(new Error("x"), { digest: "123" }))).toBe("failed");
  });

  it("leaves redirects and ended sessions to Next and the error boundary", () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;push;/de;307;",
    });
    const session = Object.assign(new Error("x"), { digest: "UNAUTHORIZED" });
    expect(() => submitFailure(redirect)).toThrow(redirect);
    expect(() => submitFailure(session)).toThrow(session);
  });
});
