/**
 * Public surface of `mz-3d-viewer`: parse STEP / IGES / BREP / 3MF / STL / OBJ / glTF locally and
 * either embed the viewer or hand the parsed three.js tree to your own scene.
 *
 * The heavy parts are already inside: OpenCascade runs in a classic worker, and the worker plus its
 * wasm are the three files next to this module (`occt/`). Nothing is uploaded anywhere.
 */
export { configureCadAssets, type CadAssetOptions } from "../loaders/cad/cadAssets";
export { WebGPUUnavailableError } from "../renderer/frames/createRenderer";

export { ACCEPTED_EXTENSIONS, detectFormat } from "../loaders/files/formats";
export { CAD_QUALITY_PRESETS, type CadQuality } from "../loaders/cad/step";
export type { LoadProgress, ModelFormat, ParsedModel, ProgressReporter } from "../loaders/mesh/types";
export type { DisplayStyle, MaterialPreset } from "../renderer/geometry/appearance";
export type { CameraView, PickMode, SectionCut, StandardView } from "../viewer/stage";
export type { GraphicsMode } from "../renderer/frames/navigationQuality";

export { parseFiles, parseModel, type ParseOptions } from "./parse";
export { createModelViewer, type ModelViewer, type ViewerOptions } from "./viewer";

export { readSurfaceData } from "./readSurfaceData";
export type { SurfaceDataset } from "../data/catalog/dataset";
export type { AssemblyEntry, SurfacePart, PressureField } from "../data/arrays/surface";
export { probePressure } from "../postprocessing/fields/pressure";

export {
  analyzePrintability,
  DEFAULT_PRINTER as PRINTABILITY_PRINTER,
  DEFAULT_PRINTABILITY_PARAMS,
  PRINTABILITY_MATERIALS
} from "../viewer/printability";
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
} from "../viewer/printability";
export { AnimatedDepthBounds } from "../interaction/navigation/animatedDepthBounds";
export { ViewDepthBounds } from "../interaction/navigation/viewDepthBounds";
