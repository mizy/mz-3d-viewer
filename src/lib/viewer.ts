import { createRenderer, type GraphicsMode, type Reconstruction, type TransparencyMode } from "../renderer";
import { Stage, ResourceScope, toDisposable, type ScenePreset } from "../viewer";
import type { CadQuality } from "../loaders/cpu";
import type { ParsedModel } from "../loaders";
import * as THREE from "three/webgpu";
import type { ParseOptions } from "./parse";

export type ViewerOptions = Readonly<{
  /** Prism tessellation quality for CAD imports. Defaults to "standard". */
  quality?: CadQuality;
  /** Canvas clear colour. Defaults to the app's near-black. */
  background?: number;
  /** Show available CAD face boundaries on load (default true). */
  edges?: boolean;
  /** Viewport quality during motion. Defaults to adaptive navigation. */
  graphicsMode?: GraphicsMode;
  reconstruction?: Reconstruction;
  /** Background, lighting and reflection preset. Defaults to the dark studio. */
  scenePreset?: ScenePreset;
  /** Translucent blend order. Defaults to weighted order-independent blending. */
  transparencyMode?: TransparencyMode;
}>;

export type ModelViewer = Readonly<{
  /** The underlying stage: camera, section planes, display modes, picking. */
  stage: Stage;
  models: Stage["models"];
  volume: Stage["volume"];
  geometry: Stage["geometry"];
  commands: Stage["commands"];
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
 * CAD display modes, section planes, picking and cursor-anchored rotation with a pivot marker.
 */
export async function createModelViewer(canvas: HTMLCanvasElement, options: ViewerOptions = {}): Promise<ModelViewer> {
  const renderer = await createRenderer(canvas);
  const stage = new Stage(renderer, canvas, options.quality);
  if (options.reconstruction !== undefined) stage.view.setReconstruction(options.reconstruction);
  if (options.graphicsMode !== undefined) stage.setGraphicsMode(options.graphicsMode);
  if (options.scenePreset !== undefined) stage.setScenePreset(options.scenePreset);
  if (options.transparencyMode !== undefined) stage.setTransparencyMode(options.transparencyMode);
  if (options.background !== undefined) {
    stage.scene.background = new THREE.Color(options.background);
  }
  stage.resize();
  if (options.edges === false) await stage.setDisplayStyle("solid");
  const resources = new ResourceScope();
  const observer = new ResizeObserver(() => stage.resize());
  observer.observe(canvas);
  resources.defer(() => stage.dispose());
  resources.add(toDisposable(observer));

  function load(input: File | readonly File[], parseOptions: ParseOptions = {}): Promise<ParsedModel[]> {
    return stage.models.load(input, parseOptions).result;
  }

  function clear(): void {
    stage.geometry.clear();
    stage.volume.clear();
    stage.models.clear();
  }

  return {
    stage, models: stage.models, geometry: stage.geometry, volume: stage.volume, commands: stage.commands,
    backend: "webgpu",
    load,
    clear,
    resize: () => stage.resize(),
    dispose: () => {
      resources.dispose();
    }
  };
}
