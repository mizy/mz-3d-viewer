/** Explicit cross-domain API. Keep implementation imports local. */
export { type CadEdgeSegment, type CadPlane, type CadFaceSpan, faceSpans, findFace } from "./arrays/cadFaces";
export { cadLayerRanks } from "./arrays/cadLayers";
export { planExplodeLayout, type ExplodeLayout, MAX_EXPLODE } from "./arrays/explodeLayout";
export type { RegionSelection } from "./arrays/screenRegion";
export type { Point3, AssemblyEntry, SurfacePart, PressureField, CadBatchBuffers, Bounds } from "./arrays/surface";
export { AssemblyTree, type AssemblyItem, type PartItem, inAssembly } from "./catalog/assembly";
export { type SurfaceDataset, type ModelFormat, type StlDataset, type SourceUnit, surfaceCounts } from "./catalog/dataset";
export { pressureDescriptor } from "./catalog/fields";
export type { SectionMode, FaceSection, InspectionView, InspectionDisplay, SectionAxis, SectionCut } from "./catalog/inspectionView";
export { ModelStore } from "./catalog/modelStore";
export { convertLength, type MeasurementUnit, millimetersPerUnit } from "./catalog/units";
export { cacheStep, cachedStep, type CadBuffers } from "./lifecycle/cadCache";
export { rememberFileFingerprint } from "./lifecycle/fileFingerprint";
export {
  fingerprintInspectionFiles,
  readInspectionViews,
  saveInspectionView,
  removeInspectionView,
  type SavedInspectionView
} from "./lifecycle/inspectionViews";
export {
  isPrismSnapshot, type PrismSnapshot, type GeometryCluster, type GeometryInput,
  type GeometryPlan, type GeometryBuilder
} from "./contracts/geometryCluster";
export { prepareGeometry, deferGeometry, drawSurface } from "./geometry/prepareGeometry";
export { planGeometry } from "./geometry/planGeometry";
export type { GridSurface, PackedGrid, SurfaceGrid } from "./contracts/surfaceGrid";
export type { VolumeField, VolumeMethod, VolumeResult } from "./contracts/volume";
export type { GeometryChunk, GeometrySource, GeometryHandle, GeometryApi } from "./contracts/geometrySource";
export { SpatialIndex } from "./geometry/spatialIndex";
export { validateChunk } from "./geometry/geometrySource";
