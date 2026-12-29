import { createFileBundle, loadObj, loadGltf, loadThreeMf, type ParsedModel, type ProgressReporter } from "../loaders";
import {
  createDefaultModelMaterial,
  disposeObject,
  renderPressureSurface,
  createCadSceneAdapter,
  renderStlSurface,
  type RenderPartsReady,
  importedSurfaceData
} from "../renderer";
import { readStl, readVtp, readCadSurface, type CadQuality, detectFormat } from "../loaders/cpu";
import type { ModelFormat } from "../data";
import type * as THREE from "three/webgpu";

export type OpenContext = {
  renderer: THREE.WebGPURenderer;
  quality: CadQuality;
  report: ProgressReporter;
  signal: AbortSignal;
  optimizeCadForViewer?: boolean;
  wholeBody?: boolean;
  onCadParts?: RenderPartsReady;
};

export async function parseOne(file: File, allFiles: File[], context: OpenContext): Promise<ParsedModel> {
  const format = detectFormat(file.name);
  if (format === null) {
    throw new Error(`不支持的文件类型：${file.name}`);
  }
  context.signal.throwIfAborted();

  const model = await decode(file, allFiles, context, format);
  try {
    model.data ??= importedSurfaceData(model, context.signal);
    return model;
  } catch (error) {
    disposeObject(model.root);
    throw error;
  }
}

async function decode(file: File, allFiles: File[], context: OpenContext, format: ModelFormat): Promise<ParsedModel> {
  switch (format) {
    case "vtp":
      return renderPressureSurface(await readVtp(file, context.signal, true), context.signal);
    case "stl":
      return renderStlSurface(await readStl(file, context.signal));
    case "obj":
      return loadObj(file, createFileBundle(allFiles), createDefaultModelMaterial);
    case "gltf":
      return loadGltf(await file.arrayBuffer(), file.name, context.renderer, createFileBundle(allFiles));
    case "3mf":
      return loadThreeMf(await file.arrayBuffer(), file.name);
    case "step":
    case "iges":
    case "brep": {
      const forViewer = context.optimizeCadForViewer === true;
      const adapter = createCadSceneAdapter(context.onCadParts, forViewer);
      const { data, batches } = await readCadSurface({ file, format, quality: context.quality,
        report: context.report, signal: context.signal, wholeBody: context.wholeBody, forViewer, onParts: adapter.onParts });
      return adapter.finish(data, batches, context.signal);
    }
  }
}
