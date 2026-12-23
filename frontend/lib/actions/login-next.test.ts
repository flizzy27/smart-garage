import { expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({ getLocale: async () => "de" }));
vi.mock("@/lib/services/auth", async () => ({ loginUser: async () => {} }));

import { loginAction } from "./auth";

it.each([
  ["/de/fuel?vehicle=v1", "/de/fuel?vehicle=v1"],
  ["//evil.example", "/de"],
  ["/\\evil.example", "/de"],
  ["https://evil.example", "/de"],
  [null, "/de"],
])("goes from %s to %s after signing in", async (next, target) => {
  const data = new FormData();
  if (next) data.set("next", next);
  await expect(loginAction(null, data)).rejects.toMatchObject({
    digest: expect.stringContaining(`;${target};`),
  });
});
