import {
  cacheStep,
  prepareGeometry,
  deferGeometry,
  isPrismSnapshot,
  cachedStep,
  type CadBuffers,
  rememberFileFingerprint,
  type ModelFormat,
  type SurfaceDataset,
  type SurfacePart,
  type CadBatchBuffers
} from "../../data";
import type { ProgressReporter } from "../files/progress";
import { cadAssetUrl } from "./cadAssets";

/** CAD tessellation quality. Coarser settings are what keeps big assemblies usable. */
export const CAD_QUALITY_PRESETS = {
  fast: { label: "快速（大装配体）", linearDeflectionType: "absolute_value", linearDeflection: 1, angularDeflection: 1 },
  standard: { label: "标准", linearDeflectionType: "absolute_value", linearDeflection: 0.2, angularDeflection: 0.5 },
  fine: { label: "精细（小零件）", linearDeflectionType: "absolute_value", linearDeflection: 0.05, angularDeflection: 0.3 }
} as const;

export type CadQuality = keyof typeof CAD_QUALITY_PRESETS;

/** Stages the worker can measure itself. Tessellation has no inside view, see below. */
type CadStage = "read" | "download" | "transfer" | "tessellate" | "assemble";

export class IncompletePrismBody extends Error {}

type WorkerOutMessage =
  | { type: "progress"; stage: CadStage; ratio: number | null; label: string }
  | { type: "log"; text: string }
  | { type: "error"; error: string; retryWhole?: boolean }
  | { type: "fingerprint"; fingerprint: string }
  | { type: "chunk" | "done"; replace?: boolean; meshes: SurfacePart[]; batches: CadBatchBuffers[] };

type CadFormat = Extract<ModelFormat, "step" | "iges" | "brep">;
/** Observers borrow completed CPU parts. Appends preserve part indices in this dataset. */
export type CadPartsReady = (data: SurfaceDataset, added: readonly SurfacePart[], batches: readonly CadBatchBuffers[]) => void;
export type CadRequest = Readonly<{
  file: File;
  format: CadFormat;
  quality: CadQuality;
  report: ProgressReporter;
  signal: AbortSignal;
  forViewer: boolean;
  wholeBody?: boolean;
  onParts?: CadPartsReady;
}>;

/** @entry Decode to typed arrays. Consumers borrow immutable buffers; cancelling terminates the worker. */
export async function readCadSurface(request: CadRequest): Promise<{ data: SurfaceDataset; batches: CadBatchBuffers[] }> {
  const parts: SurfacePart[] = [];
  const data: SurfaceDataset = {
    format: request.format, parts, warnings: [],
    sourceUnit: { label: request.format === "brep" ? "BREP 单位未知，按毫米显示" : "毫米 mm（CAD 导入器输出）", mmPerUnit: 1 }
  };
  const buffers = await readCadMeshes(request, parts, (chunk, batches) => {
    if (!chunk.length) return;
    if (chunk[0].prism) data.clusters = prepareGeometry(chunk, request.signal);
    request.onParts?.(data, chunk, batches);
  });
  request.signal.throwIfAborted();
  if (!buffers.meshes.length) throw new Error("CAD 没有产出任何网格（文件可能不是实体/曲面模型）");
  data.parts = buffers.meshes;
  if (buffers.meshes[0].prism) data.clusters ??= prepareGeometry(buffers.meshes, request.signal);
  else deferGeometry(data);
  data.warnings = collectEngineWarnings(buffers.logs);
  return { data, batches: buffers.batches };
}

function readCadMeshes({ file, format, quality, report, signal, forViewer, wholeBody }: CadRequest, streamed: SurfacePart[],
  append: (meshes: SurfacePart[], batches: CadBatchBuffers[]) => void): Promise<CadBuffers> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const indexName = `mz-prism-${crypto.randomUUID()}`;
    const worker = new Worker(cadAssetUrl("step-worker.js"));
    const logs: string[] = [];
    let ticker: number | null = null;
    let finished = false;
    let cacheKey: string | null = null;
    const packed: CadBatchBuffers[] = [];

    function stopTicker(): void {
      if (ticker !== null) window.clearInterval(ticker);
      ticker = null;
    }

    function finish(run: () => void): void {
      if (finished) return;
      finished = true;
      stopTicker();
      signal.removeEventListener("abort", cancel);
      worker.terminate();
      void releaseIndex(indexName);
      run();
    }

    const cancel = (): void => finish(() => reject(signal.reason));
    signal.addEventListener("abort", cancel, { once: true });
    worker.onerror = (event) => finish(() => reject(new Error(`CAD 解析线程失败：${event.message}`)));
    worker.onmessageerror = () => finish(() => reject(new Error("无法读取 CAD 解析结果")));
    worker.onmessage = ({ data }: MessageEvent<WorkerOutMessage>) => {
      if (finished) return;
      if (data.type === "chunk") {
        const part = data.meshes[0];
        if ((part?.prism || streamed[0]?.prism) && (data.meshes.length !== 1 || !isPrismSnapshot(part) ||
            !!data.replace !== !!streamed.length || data.batches.length)) {
          finish(() => reject(new IncompletePrismBody("Invalid Prism snapshot")));
          return;
        }
        if (data.replace) {
          const current = streamed[0]?.prism, incoming = data.meshes[0]?.prism;
          if (!current || !incoming || streamed.length !== 1 || data.meshes.length !== 1 ||
              current.bodyId !== incoming.bodyId || current.instanceId !== incoming.instanceId ||
              current.total !== incoming.total || current.clusterCount >= incoming.clusterCount || data.batches.length) {
            finish(() => reject(new Error("Invalid Prism body update")));
            return;
          }
          streamed.length = 0;
        }
        const offset = streamed.length;
        for (const mesh of data.meshes) streamed.push(mesh);
        for (const batch of data.batches) packed.push({ ...batch, members: batch.members.map((i) => i + offset) });
        try {
          append(data.meshes, data.batches);
          worker.postMessage({ type: "next" });
          stopTicker();
          report({ ratio: null, label: `已生成 ${streamed.length} 个部件…` });
        } catch (error) {
          finish(() => reject(error));
        }
      } else if (data.type === "done") {
        const id = streamed[0]?.prism;
        if (id && id.clusterCount !== id.total) {
          finish(() => reject(new IncompletePrismBody("Missing final Prism snapshot")));
          return;
        }
        const buffers = streamed.length ? { meshes: streamed, batches: packed, logs }
          : { meshes: data.meshes, batches: data.batches ?? [], logs };
        if (cacheKey !== null) cacheStep(cacheKey, buffers);
        finish(() => resolve(buffers));
      } else if (data.type === "error") {
        finish(() => reject(data.retryWhole ? new IncompletePrismBody(data.error) : new Error(data.error)));
      } else if (data.type === "log") {
        logs.push(data.text);
      } else if (data.type === "fingerprint") {
        rememberFileFingerprint(file, data.fingerprint);
        cacheKey = `${format}:${quality}:${data.fingerprint}`;
        const buffers = cachedStep(cacheKey);
        if (buffers) {
          report({ ratio: 1, label: "从本页缓存恢复网格" });
          finish(() => resolve(buffers));
        } else {
          worker.postMessage({ type: "cache-miss" });
        }
      } else if (data.type === "progress") {
        stopTicker();
        const { stage, ratio, label } = data;
        report({ ratio, label: stage === "transfer" || stage === "tessellate" ? `${label}…` : label });
        if (stage !== "transfer" && stage !== "tessellate") return;
        // Each native phase is synchronous inside the worker and has no fractional progress.
        const start = performance.now();
        ticker = window.setInterval(() => {
          const seconds = Math.max(1, Math.round((performance.now() - start) / 1000));
          const hint = stage === "tessellate" && seconds >= 12 && quality !== "fast"
            ? " · 可取消后改用「快速」精度" : "";
          report({ ratio: null, label: `${label}… 已用 ${seconds}s${hint}` });
        }, 1000);
      }
    };

    try {
      // File is a structured-cloned Blob handle. The worker owns the read buffer and can
      // read it while starting the engine. Cancelling terminates both operations.
      const params = { ...CAD_QUALITY_PRESETS[quality], linearUnit: "millimeter" };
      worker.postMessage({ file, format, indexName, params,
        faceClusters: forViewer && !wholeBody, cacheRevision: import.meta.env.MZ_CAD_REVISION });
    } catch (error) {
      finish(() => reject(error));
    }
  });
}

// Cancellation can race the nested worker closing its synchronous OPFS handle.
async function releaseIndex(name: string): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    for (let attempt = 0; attempt < 8; attempt++) {
      try { await root.removeEntry(name); return; }
      catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError") return;
        await new Promise(resolve => setTimeout(resolve, 20 * 2 ** attempt));
      }
    }
  } catch { /* Storage may be disabled. */ }
}
function collectEngineWarnings(logs: string[]): string[] {
  const unique = [...new Set(logs.map((line) => line.trim()).filter((line) => line.length > 0))];
  const warnings = unique.slice(0, 3).map((line) => `CAD 引擎提示：${line}`);
  if (unique.length > 3) {
    warnings.push(`CAD 引擎另有 ${unique.length - 3} 条提示（已折叠）`);
  }
  return warnings;
}

export function createGridWorker(): Worker {
  return new Worker(cadAssetUrl("kernel.js"), { type: "module" });
}
