const TICK_INTERVAL_MS = 15 * 60 * 1000;

let workerHandle: NodeJS.Timeout | null = null;
let workerRunning = false;

async function workerTick() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    const { runMaintenanceAlertsForAllUsers } = await import(
      "@/lib/services/notifications"
    );
    await runMaintenanceAlertsForAllUsers();
  } catch (error) {
    // Never let the background worker crash the process.
    console.error("[notifications] worker run failed:", error);
  }
  try {
    const { runDueDatabaseBackup } = await import("@/lib/services/database-backup");
    await runDueDatabaseBackup();
  } catch (error) {
    console.error("[backup] worker run failed:", error);
  } finally {
    workerRunning = false;
  }
}

export function startWorker() {
  if (workerHandle) return;

  const startDelayMs = Number(process.env.NOTIFICATION_WORKER_START_DELAY_MS ?? 30_000);
  workerHandle = setTimeout(() => {
    void workerTick();
    workerHandle = setInterval(() => {
      void workerTick();
    }, TICK_INTERVAL_MS);
  }, Number.isFinite(startDelayMs) ? startDelayMs : 30_000);

  workerHandle.unref?.();
}