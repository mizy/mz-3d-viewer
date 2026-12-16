/** Explicit cross-domain API. Keep implementation imports local. */
export { edgeLength, measureCircularEdge, measurePlanes, type CircularMeasure, type PlaneMeasure } from "./inspection/featureMeasurement";
export { bindInspectionInput, type InspectionTool } from "./inspection/inspectionInput";
export { measurePoints, scaleForPixels, type SurfaceAnchor } from "./inspection/measurement";
export { AnimatedDepthBounds, hasPoseMeshes } from "./navigation/animatedDepthBounds";
export { CameraNavigation, type StandardView, type ViewDirection, type Projection, type CameraView } from "./navigation/cameraNavigation";
export { CONTROLLER_LABEL, isControllerKind, type ControllerKind } from "./navigation/controller";
export { bindNavigationInput } from "./navigation/navigationInput";
export { ViewDepthBounds } from "./navigation/viewDepthBounds";
export { createInspectionHover } from "./picking/inspectionHover";
export { bindRegionSelection, type RegionGesture } from "./picking/region";
export { SceneSelection, type PickMode } from "./picking/selection";
