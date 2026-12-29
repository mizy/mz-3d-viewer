import { deferGeometry, type StlDataset } from "../../data";
import type { StlResult } from "./stl.worker";
import { runWorkerTask } from "../files/workerTask";

/** @entry The worker owns the file read and decode. Cancellation terminates it; the caller owns transferred arrays. */
export async function readStl(file: File, signal: AbortSignal): Promise<StlDataset> {
  const data = await runWorkerTask<File, StlResult, StlDataset>({
    create: () => new Worker(new URL("./stl.worker.ts", import.meta.url), { type: "module" }),
    request: file,
    signal,
    onErrorMessage: "无法读取 STL 数据",
    onMessage: (data, settle, fail) => {
      if (data.ok) settle(data.data);
      else fail(new Error(data.error));
    }
  });
  signal.throwIfAborted();
  deferGeometry(data);
  return data;
}
