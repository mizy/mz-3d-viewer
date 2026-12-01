import * as THREE from "three/webgpu";
import { createRenderer } from "../renderer/frames/createRenderer";
import { Stage } from "../viewer/stage";
import { disposeObject } from "../renderer/frames/dispose";
import { ACCEPTED_EXTENSIONS, primaryFiles } from "../loaders/files/formats";
import type { ParsedModel } from "../loaders/mesh/types";
import type { CadQuality } from "../loaders/cad/step";
import { parseModel, type ParseOptions } from "./parse";
import type { GraphicsMode } from "../renderer/frames/navigationQuality";

export type ViewerOptions = Readonly<{
  /** OpenCascade tessellation quality for CAD imports. Defaults to "standard". */
  quality?: CadQuality;
  /** Canvas clear colour. Defaults to the app's near-black. */
  background?: number;
  /** Show available CAD face boundaries on load (default true). */
  edges?: boolean;
  /** Viewport quality during motion. Defaults to adaptive navigation. */
  graphicsMode?: GraphicsMode;
}>;

export type ModelViewer = Readonly<{
  /** The underlying stage: camera, section planes, display modes, picking. */
  stage: Stage;
  backend: "webgpu";
  load: (input: File | readonly File[], options?: ParseOptions) => Promise<ParsedModel[]>;
  clear: () => void;
  resize: () => void;
  dispose: () => void;
}>;

/**
 * @entry A canvas, a renderer and the viewer stage, with import and framing wired up.
 *
 * This is the smallest useful embedding of the project: parse STEP/3MF/STL/…, show it with the
 * CAD display modes, and keep the camera, section and picking behaviour of the app. The app's
 * own chrome — dock, panels, pivot marker — is deliberately not part of it.
 */
export async function createModelViewer(canvas: HTMLCanvasElement, options: ViewerOptions = {}): Promise<ModelViewer> {
  const renderer = await createRenderer(canvas);
  const stage = new Stage(renderer, canvas, null);
  if (options.graphicsMode !== undefined) stage.setGraphicsMode(options.graphicsMode);
  if (options.background !== undefined) {
    stage.scene.background = new THREE.Color(options.background);
  }
  stage.resize();
  if (options.edges === false) await stage.setDisplayStyle("solid");
  const observer = new ResizeObserver(() => stage.resize());
  observer.observe(canvas);

  async function load(input: File | readonly File[], parseOptions: ParseOptions = {}): Promise<ParsedModel[]> {
    const signal = parseOptions.signal;
    signal?.throwIfAborted();
    const files = Array.isArray(input) ? [...input] : [input as File];
    const primaries = primaryFiles(files);
    if (primaries.length === 0) {
      throw new Error(`没识别到模型文件，支持：${ACCEPTED_EXTENSIONS.join(" ")}`);
    }
    const parsed: ParsedModel[] = [];
    for (const file of primaries) {
      const model = await parseModel(file, {
        ...parseOptions,
        companions: files,
        quality: parseOptions.quality ?? options.quality,
        renderer: parseOptions.renderer ?? renderer
      });
      if (signal?.aborted) {
        disposeObject(model.root);
        signal.throwIfAborted();
      }
      const handle = stage.addModel(model, file.name);
      stage.setBytes(handle.id, file.size);
      stage.fitToActive();
      parsed.push(model);
    }
    // Edges are built lazily, so the first load has to ask for them once.
    if (stage.style === "edges") await stage.setDisplayStyle("edges");
    signal?.throwIfAborted();
    return parsed;
  }

  function clear(): void {
    for (const handle of [...stage.modelList]) stage.removeModel(handle.id);
  }

  return {
    stage,
    backend: "webgpu",
    load,
    clear,
    resize: () => stage.resize(),
    dispose: () => {
      observer.disconnect();
      stage.dispose();
    }
  };
}
