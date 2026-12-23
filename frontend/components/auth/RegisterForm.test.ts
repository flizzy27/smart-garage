import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(path.join(__dirname, "RegisterForm.tsx"), "utf8");

describe("username pattern", () => {
  // Browsers compile `pattern` with the v flag and silently ignore invalid ones.
  const pattern = source.match(/pattern="([^"]+)"/)![1];
  const re = new RegExp(`^(?:${pattern})$`, "v");

  it("allows the same characters as USERNAME_RE", () => {
    expect(re.test("aZ09_-")).toBe(true);
    for (const bad of ["a b", "a.b", "a\\b", "ä"]) expect(re.test(bad)).toBe(false);
  });
});
