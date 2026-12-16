export type WorkerTask<TRequest, TMessage, TResult> = Readonly<{
  create: () => Worker;
  request: TRequest;
  transfer?: Transferable[];
  signal?: AbortSignal;
  onMessage: (message: TMessage, settle: (result: TResult) => void, fail: (error: Error) => void) => void;
  onErrorMessage?: string;
}>;

/**
 * @entry Run a one-shot worker with a single settled result. The worker is always terminated on
 * abort, success or failure so transferred buffers and listeners never leak back to the caller.
 */
export function runWorkerTask<TRequest, TMessage, TResult>(task: WorkerTask<TRequest, TMessage, TResult>): Promise<TResult> {
  return new Promise((resolve, reject) => {
    task.signal?.throwIfAborted();
    const worker = task.create();
    let settled = false;
    const close = () => {
      task.signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const settle = (result: TResult) => {
      if (settled) return;
      settled = true;
      close();
      resolve(result);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      close();
      reject(error);
    };
    const abort = () => fail(task.signal?.reason);
    task.signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<TMessage>) => {
      if (settled) return;
      try { task.onMessage(data, settle, fail); } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    };
    worker.onerror = event => fail(new Error(event.message || task.onErrorMessage || "Worker 失败"));
    worker.onmessageerror = () => fail(new Error(task.onErrorMessage || "Worker 消息无法读取"));
    try {
      if (task.transfer) worker.postMessage(task.request, task.transfer);
      else worker.postMessage(task.request);
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
