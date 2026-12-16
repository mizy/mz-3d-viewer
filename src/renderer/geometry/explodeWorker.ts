/** The caller owns this module worker and terminates it on completion or cancellation. */
export function createExplodeWorker(): Worker {
  return new Worker(new URL("./explode.worker.ts", import.meta.url), { type: "module" });
}
