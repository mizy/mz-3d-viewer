import type { StlDataset } from "../../data/catalog/dataset";
import type { StlResult } from "./stl.worker";

/** @entry The worker owns the file read and decode. Cancellation terminates it; the caller owns transferred arrays. */
export function readStl(file: File, signal: AbortSignal): Promise<StlDataset> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./stl.worker.ts", import.meta.url), { type: "module" });
    const close = () => { signal.removeEventListener("abort", abort); worker.terminate(); };
    const abort = () => { close(); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<StlResult>) => {
      close();
      if (data.ok) resolve(data.data);
      else reject(new Error(data.error));
    };
    worker.onerror = event => { close(); reject(new Error(event.message)); };
    worker.onmessageerror = () => { close(); reject(new Error("无法读取 STL 数据")); };
    try { worker.postMessage(file); } catch (error) { close(); reject(error); }
  });
}
