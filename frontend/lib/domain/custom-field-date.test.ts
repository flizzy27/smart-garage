import { afterEach, expect, it, vi } from "vitest";
import { formatCustomFieldValue, type SerializedCustomField } from "./custom-fields";

afterEach(() => vi.unstubAllEnvs());

it("shows the entered day, whatever time zone the server runs in", () => {
  vi.stubEnv("TZ", "America/New_York");
  expect(new Date("2026-12-23").getDate()).toBe(22);
  const field = { fieldType: "DATE" } as SerializedCustomField;
  expect(formatCustomFieldValue(field, "2026-12-23", "de", { yes: "", no: "" })).toBe("23.12.2026");
});
