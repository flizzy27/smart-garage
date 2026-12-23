import { expect, it, vi } from "vitest";

vi.mock("@/lib/repositories/database", () => ({ checkDatabaseConnection: async () => true }));

const { GET } = await import("./route");

it("tells strangers nothing about users or vehicles", async () => {
  const body = await (await GET()).json();
  expect(Object.keys(body).sort()).toEqual(["database", "status", "version"]);
});
