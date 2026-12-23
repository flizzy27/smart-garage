import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";

const writes = vi.hoisted(() => ({ diskFull: false }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    writeFile: async (file: string, data: Buffer) => {
      if (!writes.diskFull) return real.writeFile(file, data);
      await real.writeFile(file, data.subarray(0, 1));
      throw new Error("ENOSPC");
    },
  };
});

const { restoreStoredFile } = await import("./local");
const root = mkdtempSync(path.join(tmpdir(), "sg-storage-"));
process.env.UPLOAD_DIR = root;
afterAll(() => {
  try { rmSync(root, { recursive: true, force: true }); } catch {} // Windows may still hold a file
});

it("leaves no partial file and keeps the old one when the disk is full", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await restoreStoredFile("vehicles/v/a.pdf", Buffer.from("old"));
  writes.diskFull = true;
  await expect(restoreStoredFile("vehicles/v/a.pdf", Buffer.from("new"))).rejects.toThrow("ENOSPC");
  expect(readdirSync(path.join(root, "vehicles/v"))).toEqual(["a.pdf"]);
  expect(readFileSync(path.join(root, "vehicles/v/a.pdf"), "utf8")).toBe("old");
});
