import {
  createPrintabilityWorker,
  type PrintabilityProgress,
  type PrintabilityReport,
  type PrintabilityWorkerMessage,
  type PrintabilityWorkerRequest
} from "../viewer";
import { runWorkerTask } from "../loaders/cpu";

export type PrintabilityRun = Readonly<{
  /** Resolves with null when the caller cancels. */
  promise: Promise<PrintabilityReport | null>;
  cancel: () => void;
}>;

/**
 * Worker adapter for the UI. The geometry buffers are transferred here and are detached
 * afterwards; the caller must not reuse `request.positions` or `request.index`.
 */
export function startPrintabilityWorker(
  request: PrintabilityWorkerRequest,
  onProgress: (progress: PrintabilityProgress) => void
): PrintabilityRun {
  const controller = new AbortController();
  const promise = runWorkerTask<PrintabilityWorkerRequest, PrintabilityWorkerMessage, PrintabilityReport | null>({
    create: createPrintabilityWorker,
    request,
    transfer: request.index ? [request.positions.buffer, request.index.buffer] : [request.positions.buffer],
    signal: controller.signal,
    onErrorMessage: "打印检查 worker 崩溃",
    onMessage: (data, settle, fail) => {
      if (data.type === "progress") onProgress(data.progress);
      else if (data.type === "error") fail(new Error(data.message));
      else settle(data.report);
    }
  }).catch(error => {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  });
  return { promise, cancel: () => controller.abort() };
}
