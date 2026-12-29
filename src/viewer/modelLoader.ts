import { createEventEmitter, type EventEmitter } from "./stageEvents";
import { IncompletePrismBody, primaryFiles, ACCEPTED_EXTENSIONS, type CadQuality } from "../loaders/cpu";
import type { LoadProgress, ParsedModel } from "../loaders";
import { disposeObject } from "../renderer";
import type { Stage, ModelHandle, CameraView } from "./stage";
import type { EdgeProgress } from "./modelEdges";
import { parseOne } from "./parseOne";
import type * as THREE from "three/webgpu";

type LoadEvents = {
  progress: [progress: LoadProgress & { file: File }];
  preview: [handle: ModelHandle];
};

export type ModelLoadTask = Pick<EventEmitter<LoadEvents>, "on" | "off"> & {
  readonly result: Promise<ParsedModel[]>;
  cancel(): void;
};

export type ModelLoadOptions = Readonly<{
  quality?: CadQuality;
  signal?: AbortSignal;
  /** Sibling files referenced by OBJ, glTF, or other bundle formats. */
  companions?: readonly File[];
  /** Chooses the renderer glTF probes for compressed textures. Defaults to the stage renderer. */
  renderer?: THREE.WebGPURenderer;
  /** CAD-only render tessellation; the SDK keeps source tessellation. */
  optimizeCadForViewer?: boolean;
  onFileStart?: (file: File) => void;
  onProgress?: (progress: LoadProgress & { file: File }) => void;
  onStreaming?: (value: boolean) => void;
  onModel?: (result: { model: ParsedModel; handle: ModelHandle; file: File }) => void;
  onEdgeProgress?: EdgeProgress;
}>;

export type ModelLoader = Readonly<{
  readonly disposed: boolean;
  load(files: File | readonly File[], options?: ModelLoadOptions): ModelLoadTask;
  cancel(): void;
  dispose(): void;
}>;

type LoadOneInput = Readonly<{
  file: File;
  files: readonly File[];
  signal: AbortSignal;
  quality: CadQuality;
  renderer: THREE.WebGPURenderer;
  optimizeCadForViewer: boolean;
  wholeBody?: boolean;
  onProgress?: (progress: LoadProgress & { file: File }) => void;
  onStreaming?: (value: boolean) => void;
  onPreview(handle: ModelHandle): void;
}>;

/** @entry Publish parts as they stream, and roll the model back if the import is cancelled. */
async function loadOne(stage: Stage, input: LoadOneInput): Promise<{ model: ParsedModel; handle: ModelHandle }> {
  const { file, files, signal, quality, renderer, optimizeCadForViewer } = input;
  const preview: { handle?: ModelHandle; fitted?: CameraView } = {};
  const previous = stage.active;
  const previousView = stage.view.capture();
  try {
    const model = await parseOne(file, [...files], {
      renderer, quality, optimizeCadForViewer, signal, wholeBody: input.wholeBody,
      report: progress => input.onProgress?.({ ...progress, file }),
      onCadParts(partial, added) {
        signal.throwIfAborted();
        if (!preview.handle) {
          preview.handle = stage.models.add(partial, file.name, true);
          stage.models.setBytes(preview.handle.id, file.size);
          stage.view.fit();
          preview.fitted = stage.view.capture();
          input.onStreaming?.(true);
        } else {
          const handle = preview.handle;
          const before = handle.box;
          stage.appendCadParts(handle, added);
          if (preview.fitted && stage.active === handle && !before.containsBox(handle.box)) {
            const last = preview.fitted;
            const camera = stage.camera;
            const unchanged = camera.position.distanceToSquared(last.position) < 1e-10 &&
              Math.abs(camera.quaternion.dot(last.rotation)) > 1 - 1e-10 && camera.zoom === last.zoom &&
              stage.projectionKind === last.projection;
            if (unchanged) {
              stage.view.fit();
              preview.fitted = stage.view.capture();
            } else preview.fitted = undefined;
          }
        }
        input.onPreview(preview.handle);
      }
    });
    if (signal.aborted) {
      if (!preview.handle) disposeObject(model.root);
      signal.throwIfAborted();
    }
    if (preview.handle) {
      stage.finishCadImport(preview.handle);
      return { model, handle: preview.handle };
    }
    const handle = stage.models.add(model, file.name);
    stage.models.setBytes(handle.id, file.size);
    stage.view.fit();
    return { model, handle };
  } catch (error) {
    if (preview.handle && stage.modelList.includes(preview.handle)) {
      const wasActive = stage.active === preview.handle;
      stage.models.remove(preview.handle.id);
      if (wasActive) {
        if (previous && stage.modelList.includes(previous)) stage.models.activate(previous.id);
        stage.view.restore(previousView);
      }
    }
    if (error instanceof IncompletePrismBody && !input.wholeBody && !signal.aborted) {
      input.onProgress?.({ file, ratio: null, label: "Prism 分簇未通过校验，正在整件解析…" });
      return loadOne(stage, { ...input, wholeBody: true });
    }
    throw error;
  } finally {
    input.onStreaming?.(false);
  }
}

/**
 * @entry The only import path shared by the web app and the SDK. Cancellation aborts the current
 * file and removes its partial model; disposal rejects later loads with "Viewer disposed".
 */
export function createModelLoader(stage: Stage, defaultQuality: () => CadQuality): ModelLoader {
  const running = new Set<AbortController>();
  let disposed = false;

  function load(files: File | readonly File[], input: ModelLoadOptions = {}): ModelLoadTask {
    const events = createEventEmitter<LoadEvents>();
    const batch = [...new Set([
      ...(Array.isArray(files) ? files : [files as File]),
      ...(input.companions ?? [])
    ])];
    const controller = new AbortController();
    const signal = input.signal === undefined ? controller.signal : AbortSignal.any([input.signal, controller.signal]);
    if (input.onProgress) events.on("progress", input.onProgress);
    running.add(controller);
    // Subscribers can attach before even a synchronous decoder reports its first progress.
    const result = Promise.resolve().then(run).finally(() => {
      running.delete(controller);
      events.dispose();
    });
    return { result, cancel: () => controller.abort(), on: events.on, off: events.off };

    async function run(): Promise<ParsedModel[]> {
      signal.throwIfAborted();
      if (disposed) throw new Error("Viewer disposed");
      const primaries = primaryFiles(batch);
      if (primaries.length === 0) throw new Error(`没识别到模型文件，支持：${ACCEPTED_EXTENSIONS.join(" ")}`);
      const quality = input.quality ?? defaultQuality();
      const parsed: ParsedModel[] = [];
      for (const file of primaries) {
        if (disposed || signal.aborted) break;
        input.onFileStart?.(file);
        const { model, handle } = await loadOne(stage, {
          file, files: batch, signal, quality,
          renderer: input.renderer ?? stage.renderer,
          optimizeCadForViewer: input.optimizeCadForViewer === true,
          onProgress: progress => events.fire("progress", progress), onStreaming: input.onStreaming,
          onPreview: handle => events.fire("preview", handle)
        });
        if (disposed || signal.aborted) {
          if (stage.modelList.includes(handle)) stage.models.remove(handle.id);
          if (signal.aborted) signal.throwIfAborted();
          throw new Error("Viewer disposed");
        }
        input.onModel?.({ model, handle, file });
        parsed.push(model);
      }
      if (!disposed && !signal.aborted && stage.style === "edges") await stage.setDisplayStyle("edges", input.onEdgeProgress);
      signal.throwIfAborted();
      if (disposed) throw new Error("Viewer disposed");
      return parsed;
    }
  }

  return {
    get disposed() { return disposed; },
    load,
    cancel: () => {
      for (const controller of running) controller.abort();
    },
    dispose: () => {
      disposed = true;
      for (const controller of running) controller.abort();
      running.clear();
    }
  };
}
