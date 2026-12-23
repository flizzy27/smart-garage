/**
 * Copies of the database while the app is running.
 *
 * Plain JavaScript because two programs share it: the app (daily backup) and
 * `before-update.mjs`, which the container runs before migrations and where no
 * TypeScript tooling exists.
 */
import { access, constants, mkdir, open, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

/** @typedef {"daily" | "before-update"} SnapshotKind */
/** @typedef {"notAbsolute" | "notWritable" | "notMapped" | "noSpace" | "damaged" | "failed"} BackupErrorCode */
/** @typedef {{ name: string, kind: SnapshotKind, at: Date, sizeBytes: number }} Snapshot */

/** Left free next to the copy, so that a backup never fills the disk of the live database. */
const RESERVE_BYTES = 100 * 1024 * 1024;

const FILE_NAME = /^smart-garage-(daily|before-update)-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z\.db$/;
const TEMP_FILE = /^smart-garage-.*\.db\.tmp(-journal)?$/;

export class BackupError extends Error {
  /** @param {BackupErrorCode} code @param {unknown} [cause] */
  constructor(code, cause) {
    super(code, { cause });
    /** @type {BackupErrorCode} */
    this.code = code;
  }
}

/** @param {unknown} error @returns {BackupError} */
export function toBackupError(error) {
  if (error instanceof BackupError) return error;
  const text = String(/** @type {any} */ (error)?.code ?? "") + String(/** @type {any} */ (error)?.message ?? error);
  if (/ENOSPC|disk is full|EDQUOT/i.test(text)) return new BackupError("noSpace", error);
  if (/EACCES|EPERM|EROFS|ENOENT|ENOTDIR|EEXIST|unable to open database/i.test(text)) {
    return new BackupError("notWritable", error);
  }
  return new BackupError("failed", error);
}

/** A connection of its own: copying takes a while and must not hold up requests. */
export function openDatabase() {
  const raw = process.env.DATABASE_URL ?? "";
  const [base, query] = raw.split("?");
  const params = new URLSearchParams(query);
  params.set("connection_limit", "1");
  return new PrismaClient({ datasources: { db: { url: `${base}?${params}` } }, log: [] });
}

/** @param {{ $queryRawUnsafe: Function }} client @returns {Promise<string>} */
export async function databaseFile(client) {
  const rows = await client.$queryRawUnsafe("PRAGMA database_list;");
  return rows.find((/** @type {any} */ row) => row.name === "main").file;
}

/** @param {string} file */
export function defaultBackupDirectory(file) {
  return path.join(path.dirname(file), "backups");
}

/**
 * Creates the folder if needed and makes sure a copy in it would last.
 * @param {string} directory
 * @param {string} file The live database.
 */
export async function prepareDirectory(directory, file) {
  if (!path.isAbsolute(directory)) throw new BackupError("notAbsolute");
  try {
    await mkdir(directory, { recursive: true });
    await access(directory, constants.W_OK | constants.X_OK);
  } catch (error) {
    throw new BackupError("notWritable", error);
  }
  // In a container, a folder that is not mapped lives in the image layer and is
  // gone after the next update, together with every backup in it.
  const [target, data, root] = await Promise.all([
    stat(directory),
    stat(path.dirname(file)),
    stat(path.parse(directory).root),
  ]);
  if (target.dev === root.dev && data.dev !== root.dev) throw new BackupError("notMapped");
}

/** Newest first. @param {string} directory @returns {Promise<Snapshot[]>} */
export async function listSnapshots(directory) {
  const names = await readdir(directory);
  /** @type {Snapshot[]} */
  const snapshots = [];
  for (const name of names) {
    const match = FILE_NAME.exec(name);
    if (!match) continue;
    const info = await stat(path.join(directory, name)).catch(() => null);
    if (!info) continue;
    snapshots.push({
      name,
      kind: /** @type {SnapshotKind} */ (match[1]),
      at: new Date(`${match[2]}T${match[3]}:${match[4]}:${match[5]}Z`),
      sizeBytes: info.size,
    });
  }
  return snapshots.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * Writes a checked copy and then removes the oldest ones of the same kind.
 * Nothing is removed unless the new copy is good.
 *
 * @param {{ directory: string, kind: SnapshotKind, keep: number, now?: Date }} options
 * @returns {Promise<Snapshot>}
 */
export async function createSnapshot({ directory, kind, keep, now = new Date() }) {
  const client = openDatabase();
  let temp = "";
  try {
    const file = await databaseFile(client);
    await prepareDirectory(directory, file);
    // Left behind when the container was stopped in the middle of a backup.
    for (const name of await readdir(directory)) {
      if (TEMP_FILE.test(name)) await rm(path.join(directory, name), { force: true });
    }

    const [{ bytes }] = /** @type {any[]} */ (
      await client.$queryRawUnsafe(
        "SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size();",
      )
    );
    const disk = await statfs(directory);
    if (disk.bavail * disk.bsize < Number(bytes) + RESERVE_BYTES) throw new BackupError("noSpace");

    const stamp = now.toISOString().slice(0, 19).replaceAll(":", "-");
    const name = `smart-garage-${kind}-${stamp}Z.db`;
    temp = path.join(directory, `${name}.tmp`);
    // Unlike copying the file, this is consistent while the app keeps writing.
    await client.$executeRawUnsafe("VACUUM INTO ?", temp);

    await client.$executeRawUnsafe("ATTACH DATABASE ? AS copy", temp);
    const check = /** @type {any[]} */ (await client.$queryRawUnsafe("PRAGMA copy.quick_check;"));
    await client.$executeRawUnsafe("DETACH DATABASE copy");
    if (check[0]?.quick_check !== "ok") throw new BackupError("damaged", check[0]?.quick_check);

    const handle = await open(temp, "r+");
    await handle.sync().finally(() => handle.close());
    await rename(temp, path.join(directory, name));

    const snapshots = await listSnapshots(directory);
    for (const old of snapshots.filter((s) => s.kind === kind).slice(keep)) {
      await rm(path.join(directory, old.name), { force: true });
    }
    return /** @type {Snapshot} */ (snapshots.find((s) => s.name === name));
  } catch (error) {
    throw toBackupError(error);
  } finally {
    await client.$disconnect();
    if (temp) await rm(temp, { force: true }).catch(() => undefined);
  }
}
