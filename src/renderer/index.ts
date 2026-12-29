/** Explicit cross-domain API. Keep implementation imports local. */
export { renderPressureSurface } from "./fields/pressureSurface";
export { WebGPUUnavailableError, createRenderer } from "./frames/createRenderer";
export { disposeObject } from "./frames/dispose";
export type { BudgetRoute } from "./frames/frameBudget";
export { FrameLoop, type GraphicsFrame } from "./frames/frameLoop";
export { type GraphicsMode, isGraphicsMode } from "./frames/navigationQuality";
export { PivotGizmo } from "./frames/pivotGizmo";
export { ViewportRenderer } from "./frames/viewportRenderer";
export { isReconstruction, type TransparencyMode, type Reconstruction } from "./frames/framePlan";
export type { VolumeApi, VortexOptions } from "./volume/volumeLayer";
export {
  type DisplayStyle,
  type MaterialPreset,
  type ModelAppearance,
  createAppearance,
  applyAppearance,
  disposeAppearance,
  setMaterialPreset,
  SELECTED_EDGE_COLOR,
  type SurfaceHighlight
} from "./geometry/appearance";
export { createBakedBackdrop, type BackdropBake } from "./geometry/bakedBackdrop";
export { type EdgeHit, createEdges, sameEdge } from "./geometry/buildEdges";
export { takeCadBatches } from "./geometry/cadBatches";
export { cadFaceSpans } from "./geometry/cadFaces";
export { bindCadLayerDepth } from "./geometry/cadLayerDepth";
export { EdgeHighlight } from "./geometry/edgeHighlight";
export { createStudioEnvironment } from "./geometry/environment";
export { boxBounds, explodeParts, setExplodeOffsets, type ExplodePart, collectParts } from "./geometry/explode";
export type { ExplodeRequest, ExplodeResponse } from "./geometry/explode.worker";
export { createExplodeWorker } from "./geometry/explodeWorker";
export { checkablePart, inspectAssembledPart, inspectPart } from "./geometry/geometryCheckInput";
export type { GeometryCheckReply, GeometryCheckRequest, MeshHealth, PartGap } from "./geometry/geometryCheckProtocol";
export { createGeometryCheckWorker } from "./geometry/geometryCheckWorker";
export { importedSurfaceData } from "./geometry/importedSurfaces";
export { createInspectionLighting } from "./geometry/inspectionLighting";
export { createDefaultModelMaterial } from "./geometry/materials";
export { readCadEdge, readCadPlane } from "./geometry/measurementSources";
export { partsAlongRay } from "./geometry/partQueries";
export { partsInRegion } from "./geometry/regionPick";
export { SectionDisplay } from "./geometry/sectionDisplay";
export { faceSectionFromHit, orientedSectionPlane, sectionDepth } from "./geometry/sectionPlane";
export { createCadSceneAdapter, renderStlSurface, type RenderPartsReady } from "./geometry/surfaceAdapter";
export type { SurfaceHit } from "./geometry/surfaceHit";
export { SurfacePicker, type PickOptions } from "./geometry/surfacePicker";
export { evaluateGrid } from "./compute/surfaceGrid";
