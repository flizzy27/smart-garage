import { afterEach, describe, expect, it, vi } from "vitest";
import { getMaxImageSizeBytes, getMaxUploadSizeBytes } from "./paths";

afterEach(() => vi.unstubAllEnvs());

describe.each([
  ["MAX_UPLOAD_SIZE_MB", getMaxUploadSizeBytes, 25],
  ["MAX_IMAGE_SIZE_MB", getMaxImageSizeBytes, 10],
])("%s", (name, limit, defaultMb) => {
  it.each(["25MB", "abc", "", " ", "0", "-5", "Infinity", undefined])(
    "falls back to the default for %j",
    (value) => {
      vi.stubEnv(name, value);
      expect(limit()).toBe(defaultMb * 1024 * 1024);
    },
  );

  it("uses a valid value", () => {
    vi.stubEnv(name, "7.5");
    expect(limit()).toBe(7.5 * 1024 * 1024);
  });
});
