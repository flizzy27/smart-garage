export async function register() {
  // In this form the import is left out of the edge bundle, which cannot load it.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startWorker } = await import("./instrumentation-node");
    startWorker();
  }
}
