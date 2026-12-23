import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "u1" }));

const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-vehicles-"));
const databaseUrl = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

let prisma: typeof import("@/lib/prisma").prisma;
let vehicles: typeof import("@/lib/services/vehicles");

beforeAll(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe" },
  );
  vi.stubEnv("DATABASE_URL", databaseUrl);
  vi.stubEnv("UPLOAD_DIR", path.join(dir, "uploads"));
  ({ prisma } = await import("@/lib/prisma"));
  vehicles = await import("@/lib/services/vehicles");
});

afterAll(async () => {
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} // Windows may still hold the database file
});

const FIELDS = {
  entryMode: "manual",
  distanceUnit: "km",
  make: "VW",
  model: "Golf",
  productionYear: "2015",
  vin: "WVWZZZ1JZYW000000",
  licensePlate: "B-AB 1",
  color: "Blau",
  engineCode: "CJXA",
  powerPs: "150",
  powerKw: "110",
  torqueNm: "250",
  currentOdometerKm: "123457",
};

function form(changes: Record<string, string | File> = {}, without: string[] = []) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...FIELDS, ...changes })) {
    if (!without.includes(key)) data.set(key, value);
  }
  return data;
}

const load = (id: string) =>
  prisma.vehicle.findUniqueOrThrow({
    where: { id },
    include: { currentSpecs: true, factorySpecs: true },
  });

async function create(changes?: Record<string, string | File>) {
  const result = await vehicles.createVehicleForCurrentUser(form(changes));
  if (!result.success) throw new Error(result.error.code);
  return result.vehicleId;
}

beforeEach(async () => {
  await prisma.vehicle.deleteMany();
  await prisma.user.deleteMany();
  await prisma.user.create({
    data: { id: "u1", username: "u1", email: "u1@example.test", passwordHash: "x" },
  });
});

describe("editing a vehicle", () => {
  it("keeps corrected and cleared power values", async () => {
    const id = await create();
    await vehicles.updateVehicleForCurrentUser(id, form({ powerPs: "170", powerKw: "125", torqueNm: "" }));
    expect((await load(id)).currentSpecs).toMatchObject({ powerPs: 170, powerKw: 125, torqueNm: null });
  });

  it("does not count modifications twice", async () => {
    const id = await create();
    await prisma.vehicleModification.create({
      data: { vehicleId: id, category: "CUSTOM", name: "Chip", addedPowerPs: 30 },
    });
    await vehicles.updateVehicleForCurrentUser(id, form({ powerPs: "180" }));
    const unchanged = await load(id);
    expect(unchanged.currentSpecs?.powerPs).toBe(180);
    expect(unchanged.factorySpecs?.powerPs).toBe(150);
  });

  it("keeps the values of fields that are switched off", async () => {
    const id = await create();
    await vehicles.updateVehicleForCurrentUser(
      id,
      form({}, ["vin", "licensePlate", "color", "engineCode", "powerPs"]),
    );
    const vehicle = await load(id);
    expect(vehicle).toMatchObject({ vin: FIELDS.vin, licensePlate: FIELDS.licensePlate });
    expect(vehicle.metadata).toMatchObject({ color: "Blau" });
    expect(vehicle.currentSpecs).toMatchObject({ engineCode: "CJXA", powerPs: 150 });
  });

  it("keeps the odometer when the shown miles were not changed", async () => {
    const id = await create();
    await vehicles.updateVehicleForCurrentUser(
      id,
      form({ distanceUnit: "mi", currentOdometerKm: "76713" }),
    );
    expect((await load(id)).currentOdometerKm).toBe(123_457);
  });
});

it("refuses an oversized photo before anything is saved", async () => {
  vi.stubEnv("MAX_IMAGE_SIZE_MB", "1");
  const image = new File([new Uint8Array(2 * 1024 * 1024)], "a.jpg", { type: "image/jpeg" });
  await expect(vehicles.createVehicleForCurrentUser(form({ image }))).resolves.toEqual({
    success: false,
    error: { code: "IMAGE_TOO_LARGE" },
  });
  expect(await prisma.vehicle.count()).toBe(0);
});
