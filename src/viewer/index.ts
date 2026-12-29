/** Explicit cross-domain API. Keep implementation imports local. */
export { createDemo } from "./demo";
export type { ModelLoader, ModelLoadOptions, ModelLoadTask } from "./modelLoader";
export { ResourceScope, toDisposable } from "./resourceScope";
export type { Command, CommandHistory } from "./commands";
export { captureInspectionView, restoreInspectionView } from "./inspectionView";
export { measureCadEdge, measureCadPlanes, pickCadPlane, type EdgeReading, type PlaneAnchor, type PlaneReading } from "./measurementTools";
export { parseOne } from "./parseOne";
export {
  analyzePrintability,
  DEFAULT_PRINTER,
  DEFAULT_PRINTABILITY_PARAMS,
  PRINTABILITY_MATERIALS,
  type PrintabilityBounds,
  type PrintabilityEstimate,
  type PrintabilityInput,
  type PrintabilityIssue,
  type PrintabilityMaterial,
  type PrintabilityMaterialId,
  type PrintabilityMesh,
  type PrintabilityMeshHealth,
  type PrintabilityOptions,
  type PrintabilityOrientationId,
  type PrintabilityOrientationOption,
  type PrintabilityOverhang,
  type PrintabilityParams,
  type PrintabilityPhase,
  type PrintabilityProgress,
  type PrintabilityReport,
  type PrintabilitySeverity,
  type PrintabilitySource,
  type PrintabilityThickness,
  type PrintabilityVec3,
  normalizePrintabilityParams,
  type PrintabilityWorkerRequest,
  type PrintabilityWorkerMessage
} from "./printability";
export { createPrintabilityWorker } from "./printability/printabilityWorker";
export { type ScenePreset, isScenePreset } from "./scenePreset";
export {
  type CameraView,
  type PickMode,
  type SectionCut,
  type StandardView,
  Stage,
  type DisplayStyle,
  type MeasurementUnit,
  type ControllerKind,
  type Projection,
  DEFAULT_EDGE_WIDTH,
  type ModelHandle,
  convertLength,
  type ViewDirection,
  type SectionAxis
} from "./stage";
export { sampleSurfaceGrids } from "./compute";
