/** The caller owns this module worker and terminates it on completion or cancellation. */
export function createGeometryCheckWorker(): Worker {
  return new Worker(new URL("./geometryCheck.worker.ts", import.meta.url), { type: "module" });
}
