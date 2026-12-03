import * as THREE from "three/webgpu";
import type { InspectionView } from "../data/catalog/inspectionView";
import type { Stage } from "./stage";

/** @entry Serialize the active model and camera as portable, validated view settings. */
export function captureInspectionView(stage: Stage): InspectionView | null {
  const display = stage.captureInspectionDisplay();
  if (!display) return null;
  const camera = stage.captureCameraView();
  return { ...display, camera: { ...camera, position: camera.position.toArray(), rotation: camera.rotation.toArray(),
    up: camera.up.toArray(), target: camera.target.toArray() } };
}

export function restoreInspectionView(stage: Stage, view: InspectionView): void {
  stage.restoreInspectionDisplay(view);
  const { camera } = view;
  stage.restoreCameraView({ ...camera, position: new THREE.Vector3(...camera.position),
    rotation: new THREE.Quaternion(...camera.rotation).normalize(), up: new THREE.Vector3(...camera.up),
    target: new THREE.Vector3(...camera.target) });
}
