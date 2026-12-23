import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  save: vi.fn(async () => ({ storageKey: "vehicles/v1/documents/a.pdf" })),
  create: vi.fn(async () => ({ id: "d1" })),
}));
const records = [
  { id: "r1", vehicleId: "v1" },
  { id: "foreign", vehicleId: "v2" },
];

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "alice" }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    maintenanceRecord: {
      findFirst: async ({ where }: { where: { id: string; vehicleId: string } }) =>
        records.find((row) => row.id === where.id && row.vehicleId === where.vehicleId) ?? null,
    },
    fuelEntry: {
      findFirst: async ({ where }: { where: { id: string; vehicleId: string } }) =>
        where.id === "f1" && where.vehicleId === "v1" ? { id: "f1" } : null,
    },
  },
}));
vi.mock("@/lib/repositories/vehicles", () => ({ findVehicleById: async () => ({ id: "v1" }) }));
vi.mock("@/lib/repositories/documents", () => ({ createVehicleFileDocument: mocks.create }));
vi.mock("@/lib/storage/local", () => ({ saveVehicleDocument: mocks.save }));

import { uploadVehicleDocument } from "./documents";

const file = new File(["x"], "a.pdf", { type: "application/pdf" });
const upload = (maintenanceRecordId: string | null) =>
  uploadVehicleDocument({ vehicleId: "v1", category: null, maintenanceRecordId }, file);

beforeEach(() => vi.clearAllMocks());

describe("uploadVehicleDocument", () => {
  it.each(["foreign", "unknown"])(
    "refuses the %s maintenance record before storing the file",
    async (id) => {
      await expect(upload(id)).rejects.toThrow("MAINTENANCE_RECORD_NOT_FOUND");
      expect(mocks.save).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it.each(["r1", null])("accepts %s", async (maintenanceRecordId) => {
    expect(await upload(maintenanceRecordId)).toBe("d1");
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ maintenanceRecordId }));
  });

  it("attaches a receipt only to a fill-up of the same vehicle", async () => {
    const attach = (fuelEntryId: string) =>
      uploadVehicleDocument({ vehicleId: "v1", category: null, fuelEntryId }, file);
    await expect(attach("foreign")).rejects.toThrow("FUEL_ENTRY_NOT_FOUND");
    expect(mocks.save).not.toHaveBeenCalled();
    await attach("f1");
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ fuelEntryId: "f1", purpose: "RECEIPT" }),
    );
  });
});
