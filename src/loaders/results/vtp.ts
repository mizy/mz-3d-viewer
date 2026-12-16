import type { PressureSurface } from "../../postprocessing";
import type { VtpResult } from "./vtp.worker";
import { runWorkerTask } from "../files/workerTask";

/** @entry The worker owns XML parsing. Abort terminates it; successful buffers transfer to the caller. */
export function readVtp(file: File, signal: AbortSignal, forDisplay = false): Promise<PressureSurface> {
  return runWorkerTask<{ file: File; forDisplay: boolean }, VtpResult, PressureSurface>({
    create: () => new Worker(new URL("./vtp.worker.ts", import.meta.url), { type: "module" }),
    request: { file, forDisplay },
    signal,
    onErrorMessage: "无法读取压力场",
    onMessage: (data, settle, fail) => {
      if (data.ok) settle(data.surface);
      else fail(new Error(data.error));
    }
  });
}
