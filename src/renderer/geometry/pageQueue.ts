import type { PageRequest, PageResponse } from "./protocol";

type PageJob = {
  table?: object;
  request(reuse: boolean): PageRequest;
  complete(result: PageResponse): void;
};
type Batch = { jobs: PageJob[]; next: number };

/** Two in-flight page copies per viewport, including when several models are loaded. */
export class PageQueue {
  private readonly batches = new Set<Batch>();
  private readonly tables = new WeakMap<Worker, object>();
  private readonly workers = new Map<Worker, Batch>();

  add(jobs: PageJob[]) {
    const batch = { jobs, next: 0 };
    if (jobs.length) this.batches.add(batch);
    this.pump();
    return () => {
      this.batches.delete(batch);
      for (const [worker, active] of this.workers) {
        if (active !== batch) continue;
        worker.terminate();
        this.workers.delete(worker);
      }
      this.pump();
    };
  }

  private pump() {
    while (this.workers.size < 2 && this.batches.size) {
      try {
        this.submit(new Worker(new URL("./page.worker.ts", import.meta.url), { type: "module" }));
      } catch {
        this.failQueue();
      }
    }
  }

  private failQueue() {
    for (const batch of this.batches) {
      while (batch.next < batch.jobs.length) {
        batch.jobs[batch.next++].complete({ ok: false, message: "Worker unavailable" });
      }
    }
    this.batches.clear();
  }

  private submit(worker: Worker) {
    const batch = this.batches.values().next().value;
    if (!batch) {
      this.workers.delete(worker);
      worker.terminate();
      return;
    }
    this.workers.set(worker, batch);
    const job = batch.jobs[batch.next++];
    this.batches.delete(batch);
    if (batch.next < batch.jobs.length) this.batches.add(batch);
    worker.onmessage = ({ data }: MessageEvent<PageResponse>) => {
      if (!this.workers.has(worker)) return;
      job.complete(data);
      this.submit(worker);
    };
    const fail = () => {
      if (!this.workers.delete(worker)) return;
      worker.terminate();
      job.complete({ ok: false, message: "Page worker failed" });
      this.failQueue();
    };
    worker.onerror = worker.onmessageerror = fail;
    try {
      const request = job.request(!!job.table && job.table === this.tables.get(worker));
      const transfer: Transferable[] = [];
      const vertices = request.mode === "page" ? request : request.vertices;
      if (vertices) transfer.push(vertices.positions.buffer);
      if (vertices?.normals) transfer.push(vertices.normals.buffer);
      if (request.mode === "indexed") transfer.push(request.index.buffer);
      if (job.table) this.tables.set(worker, job.table);
      else this.tables.delete(worker);
      worker.postMessage(request, { transfer });
    } catch { fail(); }
  }
}
export type { PageJob };
