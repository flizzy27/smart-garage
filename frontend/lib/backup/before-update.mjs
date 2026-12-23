/**
 * Run by the container before `prisma migrate deploy`: if an update brings new
 * migrations, the database is copied first. A failed copy is reported in the
 * log and in Settings, but does not keep the app from starting.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createSnapshot,
  databaseFile,
  defaultBackupDirectory,
  openDatabase,
  toBackupError,
} from "./snapshot.mjs";

const KEEP = 3;

/** @param {string} migrationsDir */
export async function backupBeforeUpdate(migrationsDir) {
  // Connecting would create a missing database file.
  const configured = (process.env.DATABASE_URL ?? "").replace(/^file:/, "").split("?")[0];
  if (path.isAbsolute(configured) && (!existsSync(configured) || statSync(configured).size === 0)) {
    return "new";
  }

  const client = openDatabase();
  try {
    /** @type {Array<{ migration_name: string, finished: number }>} */
    const applied = await client
      .$queryRawUnsafe(
        `SELECT migration_name, finished_at IS NOT NULL AS finished
         FROM _prisma_migrations WHERE rolled_back_at IS NULL`,
      )
      .catch(() => []);
    if (applied.length === 0) return "new";
    // After a failed migration the container restarts again and again. Copies of
    // that state would push out the good one from before the update.
    if (applied.some((row) => !Number(row.finished))) return "unfinished";
    const known = new Set(applied.map((row) => row.migration_name));
    const pending = readdirSync(migrationsDir, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && !known.has(entry.name),
    );
    if (pending.length === 0) return "upToDate";

    const settings = /** @type {Array<{ value: string }>} */ (
      await client
        .$queryRawUnsafe(`SELECT value FROM "AppSetting" WHERE key = 'backup.directory'`)
        .catch(() => [])
    );
    const directory = settings[0]?.value || defaultBackupDirectory(await databaseFile(client));
    console.log(`[startup] Backing up the database to ${directory} before the update…`);
    try {
      const snapshot = await createSnapshot({ directory, kind: "before-update", keep: KEEP });
      console.log(`[startup] Backup complete: ${snapshot.name}`);
      return "done";
    } catch (error) {
      const { code, cause } = toBackupError(error);
      console.error(`[startup] WARNING: no backup before this update (${code}).`, cause ?? "");
      console.error("[startup] The update continues. Check Settings -> Data & export in the app.");
      await client.appSetting
        .upsert({
          where: { key: "backup.lastError" },
          create: { key: "backup.lastError", value: JSON.stringify({ at: new Date(), code }) },
          update: { value: JSON.stringify({ at: new Date(), code }) },
        })
        .catch(() => undefined);
      return "failed";
    }
  } finally {
    await client.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await backupBeforeUpdate(process.argv[2] ?? "./prisma/migrations").catch((error) => {
    console.error("[startup] WARNING: the backup before the update could not be started.", error);
    return "failed";
  });
  if (result === "unfinished") {
    console.error("[startup] An earlier update did not finish. Its backup is kept, no new one is made.");
  }
}
