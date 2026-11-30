import type { PressureSurface } from "../../postprocessing/presentation/pressureDisplay";
import type { VtpResult } from "./vtp.worker";

/** @entry The worker owns XML parsing. Abort terminates it; successful buffers transfer to the caller. */
export function readVtp(file: File, signal: AbortSignal, forDisplay = false): Promise<PressureSurface> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./vtp.worker.ts", import.meta.url), { type: "module" });
    const close = () => { signal.removeEventListener("abort", abort); worker.terminate(); };
    const abort = () => { close(); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<VtpResult>) => {
      close();
      if (data.ok) resolve(data.surface);
      else reject(new Error(data.error));
    };
    worker.onerror = (event) => { close(); reject(new Error(event.message)); };
    worker.onmessageerror = () => { close(); reject(new Error("无法读取压力场")); };
    try { worker.postMessage({ file, forDisplay }); } catch (error) { close(); reject(error); }
  });
}
