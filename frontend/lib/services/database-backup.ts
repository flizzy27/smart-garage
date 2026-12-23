import { requireAdmin } from "@/lib/auth/current-user";
import {
  BackupError,
  createSnapshot,
  databaseFile,
  defaultBackupDirectory,
  listSnapshots,
  prepareDirectory,
  toBackupError,
} from "@/lib/backup/snapshot.mjs";
import { prisma } from "@/lib/prisma";
import { APP_SETTING_KEYS, getAppSetting, setAppSetting } from "@/lib/repositories/app-settings";

export type BackupErrorCode = BackupError["code"];

const DEFAULT_KEEP = 7;
export const MAX_KEEP = 60;
const DAY_MS = 86_400_000;
const RETRY_MS = 3_600_000;

async function getConfig() {
  const [file, directory, keep] = await Promise.all([
    databaseFile(prisma),
    getAppSetting(APP_SETTING_KEYS.backupDirectory),
    getAppSetting(APP_SETTING_KEYS.backupKeep),
  ]);
  const defaultDirectory = defaultBackupDirectory(file);
  return {
    file,
    defaultDirectory,
    directory: directory ?? defaultDirectory,
    keep: Number(keep) || DEFAULT_KEEP,
  };
}

async function getLastError(): Promise<{ at: string; code: BackupErrorCode } | null> {
  const stored = await getAppSetting(APP_SETTING_KEYS.backupLastError);
  return stored ? JSON.parse(stored) : null;
}

async function backUp(now: Date): Promise<BackupErrorCode | null> {
  const { directory, keep } = await getConfig();
  try {
    await createSnapshot({ directory, kind: "daily", keep, now });
    await setAppSetting(APP_SETTING_KEYS.backupLastError, null);
    return null;
  } catch (error) {
    const { code, cause } = toBackupError(error);
    console.error(`[backup] failed (${code}), folder ${directory}:`, cause ?? "");
    await setAppSetting(
      APP_SETTING_KEYS.backupLastError,
      JSON.stringify({ at: now.toISOString(), code }),
    );
    return code;
  }
}

// The worker and the settings page are separate bundles with their own modules.
const shared = globalThis as unknown as { backupRunning?: Promise<BackupErrorCode | null> };

function backUpOnce(now: Date): Promise<BackupErrorCode | null> {
  shared.backupRunning ??= backUp(now).finally(() => {
    shared.backupRunning = undefined;
  });
  return shared.backupRunning;
}

/** Called by the background worker. Backs up once a day, after a failure every hour. */
export async function runDueDatabaseBackup(now = new Date()): Promise<void> {
  const { directory } = await getConfig();
  const lastError = await getLastError();
  if (lastError && Math.abs(now.getTime() - Date.parse(lastError.at)) < RETRY_MS) return;

  const snapshots = await listSnapshots(directory).catch(() => []);
  const last = snapshots.find((s) => s.kind === "daily" && s.at <= now);
  if (last && now.getTime() - last.at.getTime() < DAY_MS) return;
  await backUpOnce(now);
}

export async function backUpNow(): Promise<BackupErrorCode | null> {
  await requireAdmin();
  return backUpOnce(new Date());
}

/** An empty folder means the default one. */
export async function saveBackupSettings(input: { directory: string; keep: number }) {
  await requireAdmin();
  if (!Number.isInteger(input.keep) || input.keep < 1 || input.keep > MAX_KEEP) {
    throw new Error("INVALID_KEEP");
  }
  const { file, directory: previous, defaultDirectory } = await getConfig();
  const directory = input.directory.trim();
  if (directory) await prepareDirectory(directory, file);
  await setAppSetting(APP_SETTING_KEYS.backupDirectory, directory || null);
  await setAppSetting(APP_SETTING_KEYS.backupKeep, String(input.keep));
  // The error was about the old folder. Clearing it also lets the next run try right away.
  if ((directory || defaultDirectory) !== previous) {
    await setAppSetting(APP_SETTING_KEYS.backupLastError, null);
  }
}

export async function getBackupStatus() {
  await requireAdmin();
  const [{ directory, defaultDirectory, keep }, lastError] = await Promise.all([
    getConfig(),
    getLastError(),
  ]);
  const snapshots = await listSnapshots(directory).catch(() => []);
  const last = snapshots[0];
  return {
    directory,
    defaultDirectory,
    keep,
    count: snapshots.length,
    totalBytes: snapshots.reduce((sum, s) => sum + s.sizeBytes, 0),
    last: last ? { at: last.at.toISOString(), name: last.name } : null,
    lastError,
  };
}

export type BackupStatus = Awaited<ReturnType<typeof getBackupStatus>>;
