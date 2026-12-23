import { beforeEach, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn(async () => []));
vi.mock("@/lib/prisma", () => ({ prisma: { userNotificationSettings: { findMany } } }));

import { listUsersForNotificationScheduling } from "./notifications";

beforeEach(() => findMany.mockClear());

it("never schedules reminders for deactivated users", async () => {
  await listUsersForNotificationScheduling();
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { user: { isActive: true } } }),
  );
});
