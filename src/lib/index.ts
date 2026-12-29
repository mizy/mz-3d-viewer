/**
 * Public surface of `mz-3d-viewer`: parse STEP / IGES / BREP / 3MF / STL / OBJ / glTF locally and
 * either embed the viewer or hand the parsed three.js tree to your own scene.
 *
 * The heavy parts are already inside: Prism runs in a classic worker, and the worker plus its
 * wasm are packaged next to this module (`prism/`). Nothing is uploaded anywhere.
 */
export { configureCadAssets, type CadAssetOptions } from "../loaders/cpu";
export { createRenderer, WebGPUUnavailableError } from "../renderer";
export { ACCEPTED_EXTENSIONS, detectFormat } from "../loaders/cpu";
export { CAD_QUALITY_PRESETS, type CadQuality } from "../loaders/cpu";
export type { LoadProgress, ModelFormat, ParsedModel, ProgressReporter } from "../loaders";
export type { DisplayStyle, MaterialPreset } from "../renderer";
export type { CameraView, PickMode, SectionCut, StandardView } from "../viewer";
export type { GraphicsMode, Reconstruction, VortexOptions, VolumeApi } from "../renderer";
export type { GeometrySource, GeometryChunk, GeometryHandle, GeometryApi, GeometryCluster as SurfaceCluster } from "../data";
export type { VolumeMethod } from "../data";
export type { TransparencyMode } from "../renderer";
export type { ScenePreset } from "../viewer";
export { parseFiles, parseModel, type ParseOptions } from "./parse";
export { createModelViewer, type ModelViewer, type ViewerOptions } from "./viewer";
export { readSurfaceData } from "./readSurfaceData";
export type { SurfaceDataset } from "../data";
export type { AssemblyEntry, SurfacePart, PrismSnapshot as GeometryCluster, PressureField } from "../data";
export { probePressure } from "../postprocessing";

export {
  analyzePrintability,
  DEFAULT_PRINTER as PRINTABILITY_PRINTER,
  DEFAULT_PRINTABILITY_PARAMS,
  PRINTABILITY_MATERIALS
} from "../viewer";
export type {
  PrintabilityBounds,
  PrintabilityEstimate,
  PrintabilityInput,
  PrintabilityIssue,
  PrintabilityMaterial,
  PrintabilityMaterialId,
  PrintabilityMesh,
  PrintabilityMeshHealth,
  PrintabilityOptions,
  PrintabilityOrientationId,
  PrintabilityOrientationOption,
  PrintabilityOverhang,
  PrintabilityParams,
  PrintabilityPhase,
  PrintabilityProgress,
  PrintabilityReport,
  PrintabilitySeverity,
  PrintabilitySource,
  PrintabilityThickness,
  PrintabilityVec3
} from "../viewer";
export { AnimatedDepthBounds } from "../interaction";
export { ViewDepthBounds } from "../interaction";
export type { Command, CommandHistory, ModelLoadOptions, ModelLoadTask } from "../viewer";
export { sampleSurfaceGrids } from "../viewer";
export type { GridSurface, SurfaceGrid } from "../data";
