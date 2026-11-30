import type * as THREE from "three/webgpu";
import { createFileBundle } from "../loaders/mesh/companions";
import { createDefaultModelMaterial } from "../renderer/geometry/materials";
import { loadObj } from "../loaders/mesh/obj";
import { readStl } from "../loaders/mesh/stl";
import { loadGltf } from "../loaders/mesh/gltf";
import { loadThreeMf } from "../loaders/mesh/three-mf";
import { renderPressureSurface } from "../renderer/fields/pressureSurface";
import { createCadSceneAdapter, renderStlSurface, type RenderPartsReady } from "../renderer/geometry/surfaceAdapter";
import { importedSurfaceData } from "../renderer/geometry/importedSurfaces";
import { readVtp } from "../loaders/results/vtp";
import { readCadSurface, type CadQuality } from "../loaders/cad/step";
import type { ParsedModel } from "../loaders/mesh/types";
import type { ModelFormat } from "../data/catalog/dataset";
import type { ProgressReporter } from "../loaders/files/progress";
import { detectFormat } from "../loaders/files/formats";

export type OpenContext = {
  renderer: THREE.WebGPURenderer;
  quality: CadQuality;
  report: ProgressReporter;
  signal: AbortSignal;
  optimizeCadForViewer?: boolean;
  onCadParts?: RenderPartsReady;
};

export async function parseOne(file: File, allFiles: File[], context: OpenContext): Promise<ParsedModel> {
  const format = detectFormat(file.name);
  if (format === null) {
    throw new Error(`不支持的文件类型：${file.name}`);
  }
  context.signal.throwIfAborted();

  const model = await decode(file, allFiles, context, format);
  model.data ??= importedSurfaceData(model);
  return model;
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
        report: context.report, signal: context.signal, forViewer, onParts: adapter.onParts });
      return adapter.finish(data, batches, context.signal);
    }
  }
}
