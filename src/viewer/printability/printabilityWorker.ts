/** The caller owns this module worker and terminates it on completion or cancellation. */
export function createPrintabilityWorker(): Worker {
  return new Worker(new URL("./printability.worker.ts", import.meta.url), { type: "module" });
}
