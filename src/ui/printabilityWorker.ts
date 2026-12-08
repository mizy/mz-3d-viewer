import type {
  PrintabilityProgress,
  PrintabilityReport,
  PrintabilityWorkerMessage,
  PrintabilityWorkerRequest
} from "../viewer/printability";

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
  const worker = new Worker(new URL("../viewer/printability/printability.worker.ts", import.meta.url), { type: "module" });
  let settled = false;
  let resolveRun: (report: PrintabilityReport | null) => void = () => {};
  let rejectRun: (error: Error) => void = () => {};

  const cleanup = (): void => {
    worker.terminate();
  };
  const finish = (report: PrintabilityReport | null): void => {
    if (settled) return;
    settled = true;
    cleanup();
    resolveRun(report);
  };
  const fail = (error: Error): void => {
    if (settled) return;
    settled = true;
    cleanup();
    rejectRun(error);
  };

  const promise = new Promise<PrintabilityReport | null>((resolve, reject) => {
    resolveRun = resolve;
    rejectRun = reject;
  });
  worker.onerror = (event) => fail(new Error(event.message || "打印检查 worker 崩溃"));
  worker.onmessage = ({ data }: MessageEvent<PrintabilityWorkerMessage>) => {
    if (data.type === "progress") onProgress(data.progress);
    else if (data.type === "error") fail(new Error(data.message));
    else finish(data.report);
  };

  try {
    worker.postMessage(request, [request.positions.buffer]);
  } catch (error) {
    fail(error instanceof Error ? error : new Error(String(error)));
  }
  return { promise, cancel: () => finish(null) };
}
