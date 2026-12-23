import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ userId: "owner" }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => auth.userId }));

const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-receipts-"));
const databaseUrl = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

let prisma: typeof import("@/lib/prisma").prisma;

beforeAll(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe" },
  );
  vi.stubEnv("DATABASE_URL", databaseUrl);
  vi.stubEnv("UPLOAD_DIR", path.join(dir, "uploads"));
  ({ prisma } = await import("@/lib/prisma"));
});

afterAll(async () => {
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} // Windows may still hold the database file
});

it("links a receipt to its fill-up, for the owner only, and keeps it in a backup", async () => {
  const { uploadVehicleDocument } = await import("@/lib/services/documents");
  const { listReceipts } = await import("@/lib/repositories/documents");
  const { buildUserExport, importUserBackup } = await import("@/lib/export/backup");

  for (const id of ["owner", "friend"]) {
    await prisma.user.create({ data: { id, username: id, email: `${id}@example.test`, passwordHash: "x" } });
  }
  await prisma.vehicle.create({
    data: {
      id: "v1",
      ownerUserId: "owner",
      shares: { create: { userId: "friend", role: "EDITOR" } },
      fuelEntries: { create: { id: "f1", filledAt: new Date(), totalCostCents: 100, createdByUserId: "owner" } },
    },
  });
  const file = new File(["x"], "shell.pdf", { type: "application/pdf" });
  await uploadVehicleDocument({ vehicleId: "v1", category: null, fuelEntryId: "f1" }, file);

  const names = async (userId: string) =>
    (await listReceipts(userId, "fuelEntryId")).f1?.map((receipt) => receipt.name);
  expect(await names("owner")).toEqual(["shell.pdf"]);
  expect(await names("friend")).toBeUndefined();

  const backup = JSON.parse(JSON.stringify(await buildUserExport("owner")));
  await importUserBackup("owner", backup);
  expect(await names("owner")).toEqual(["shell.pdf"]);

  await prisma.fuelEntry.deleteMany();
  expect(await prisma.document.count({ where: { deletedAt: null } })).toBe(1);
});
