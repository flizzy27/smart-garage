import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const admin = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/lib/auth/current-user", () => ({
  requireAdmin: async () => {
    if (!admin.allowed) throw new Error("FORBIDDEN");
  },
}));

const dir = mkdtempSync(path.join(tmpdir(), "smart-garage-backup-"));
const file = path.join(dir, "test.db");
const backups = path.join(dir, "backups");
const LAST_MIGRATION = readdirSync("prisma/migrations").filter((n) => /^\d/.test(n)).sort().at(-1)!;

let prisma: PrismaClient;
let service: typeof import("./database-backup");
let backupBeforeUpdate: typeof import("@/lib/backup/before-update.mjs").backupBeforeUpdate;

const names = (folder = backups) => (existsSync(folder) ? readdirSync(folder).sort() : []);
const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  const url = `file:${file.replace(/\\/g, "/")}`;
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  vi.stubEnv("DATABASE_URL", url);
  ({ prisma } = await import("@/lib/prisma"));
  service = await import("./database-backup");
  ({ backupBeforeUpdate } = await import("@/lib/backup/before-update.mjs"));
});

afterAll(async () => {
  await prisma?.$disconnect();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

beforeEach(async () => {
  admin.allowed = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  rmSync(backups, { recursive: true, force: true });
  await prisma.appSetting.deleteMany();
  await prisma.user.deleteMany();
});

describe("daily backup", () => {
  it("is a complete database, including what was written a moment ago", async () => {
    await prisma.user.create({ data: { username: "u", email: "u@example.test", passwordHash: "x" } });
    const writes = Array.from({ length: 20 }, (_, i) =>
      prisma.appSetting.create({ data: { key: `during.${i}`, value: "x" } }),
    );
    await Promise.all([service.runDueDatabaseBackup(at("2026-12-23T02:00:00Z")), ...writes]);

    expect(names()).toEqual(["smart-garage-daily-2026-12-23T02-00-00Z.db"]);
    const url = `file:${path.join(backups, names()[0]).replace(/\\/g, "/")}`;
    const copy = new PrismaClient({ datasources: { db: { url } } });
    try {
      expect(await copy.user.count()).toBe(1);
    } finally {
      await copy.$disconnect();
    }
  });

  it("runs once a day and keeps only the newest copies", async () => {
    await service.saveBackupSettings({ directory: "", keep: 2 });
    mkdirSync(backups, { recursive: true });
    writeFileSync(path.join(backups, "my-own.db"), "x");
    writeFileSync(path.join(backups, "smart-garage-before-update-2026-01-01T00-00-00Z.db"), "x");
    writeFileSync(path.join(backups, "smart-garage-daily-2026-12-19T00-00-00Z.db.tmp"), "x");
    for (const time of ["20T02", "20T14", "21T02", "22T03"]) {
      await service.runDueDatabaseBackup(at(`2026-12-${time}:00:00Z`));
    }
    expect(names()).toEqual([
      "my-own.db",
      "smart-garage-before-update-2026-01-01T00-00-00Z.db",
      "smart-garage-daily-2026-12-21T02-00-00Z.db",
      "smart-garage-daily-2026-12-22T03-00-00Z.db",
    ]);
  });

  it("reports a failure, tries again after an hour and clears it on success", async () => {
    writeFileSync(backups, "a file where the folder should be");
    await service.runDueDatabaseBackup(at("2026-12-23T02:00:00Z"));
    expect((await service.getBackupStatus()).lastError).toEqual({
      at: "2026-12-23T02:00:00.000Z",
      code: "notWritable",
    });

    rmSync(backups);
    await service.runDueDatabaseBackup(at("2026-12-23T02:30:00Z"));
    expect(names()).toEqual([]);
    await service.runDueDatabaseBackup(at("2026-12-23T03:00:00Z"));
    expect(await service.getBackupStatus()).toMatchObject({ lastError: null, count: 1 });
  });

  it("does not start twice at the same time", async () => {
    expect(await Promise.all([service.backUpNow(), service.backUpNow()])).toEqual([null, null]);
    expect(names()).toHaveLength(1);
  });
});

describe("settings", () => {
  it("are for admins only", async () => {
    admin.allowed = false;
    await expect(service.getBackupStatus()).rejects.toThrow("FORBIDDEN");
    await expect(service.backUpNow()).rejects.toThrow("FORBIDDEN");
    await expect(service.saveBackupSettings({ directory: "", keep: 3 })).rejects.toThrow("FORBIDDEN");
    expect(names()).toEqual([]);
  });

  it("refuse unusable values and accept another folder", async () => {
    const save = (directory: string, keep = 3) => service.saveBackupSettings({ directory, keep });
    await expect(save("backups")).rejects.toThrow("notAbsolute");
    await expect(save(path.join(file, "sub"))).rejects.toThrow("notWritable");
    await expect(save("", 0)).rejects.toThrow("INVALID_KEEP");
    await expect(save("", 1.5)).rejects.toThrow("INVALID_KEEP");
    expect((await service.getBackupStatus()).directory).toBe(backups);

    writeFileSync(backups, "a file where the folder should be");
    expect(await service.backUpNow()).toBe("notWritable");
    await save("", 4);
    expect((await service.getBackupStatus()).lastError?.code).toBe("notWritable");
    rmSync(backups);

    const other = path.join(dir, "it's elsewhere");
    await save(other);
    expect((await service.getBackupStatus()).lastError).toBeNull();
    expect(await service.backUpNow()).toBeNull();
    expect(names(other)).toHaveLength(1);
    expect(existsSync(backups)).toBe(false);
  });
});

describe("backup before an update", () => {
  it("is made only when migrations are pending, and keeps three", async () => {
    expect(await backupBeforeUpdate("prisma/migrations")).toBe("upToDate");
    expect(names()).toEqual([]);

    const migrations = path.join(dir, "migrations");
    cpSync("prisma/migrations", migrations, { recursive: true });
    mkdirSync(path.join(migrations, "29990101000000_next"), { recursive: true });
    for (let day = 1; day <= 4; day += 1) {
      vi.useFakeTimers({ toFake: ["Date"], now: at(`2026-12-0${day}T00:00:00Z`) });
      expect(await backupBeforeUpdate(migrations)).toBe("done");
    }
    vi.useRealTimers();
    expect(names().map((name) => name.slice(27, 37))).toEqual(["2026-12-02", "2026-12-03", "2026-12-04"]);

    await prisma.appSetting.create({ data: { key: "backup.directory", value: path.join(file, "x") } });
    expect(await backupBeforeUpdate(migrations)).toBe("failed");
    expect((await service.getBackupStatus()).lastError?.code).toBe("notWritable");
  });

  it("leaves the good copy alone while a failed migration is stuck", async () => {
    const set = (finished: Date | null) =>
      prisma.$executeRaw`UPDATE _prisma_migrations SET finished_at = ${finished} WHERE migration_name = ${LAST_MIGRATION}`;
    await set(null);
    try {
      expect(await backupBeforeUpdate("prisma/migrations")).toBe("unfinished");
    } finally {
      await set(new Date());
    }
  });

  it("does nothing on a fresh installation", async () => {
    const missing = path.join(dir, "missing.db").replace(/\\/g, "/");
    vi.stubEnv("DATABASE_URL", `file:${missing}`);
    expect(await backupBeforeUpdate("prisma/migrations")).toBe("new");
    expect(existsSync(missing)).toBe(false);
    vi.stubEnv("DATABASE_URL", `file:${file.replace(/\\/g, "/")}`);
  });
});
