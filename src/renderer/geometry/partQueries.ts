import * as THREE from "three/webgpu";
import { cadLayerDepth } from "./cadLayerDepth";
import { CadRay } from "./cadRay";

export type ViewQuery = Readonly<{ camera: THREE.Camera; viewport: DOMRectReadOnly; planes: readonly THREE.Plane[] }>;
type Parts = readonly { mesh: THREE.Mesh }[];
type CachedBounds = { geometry: THREE.BufferGeometry; world: THREE.Matrix4; box: THREE.Box3 };
const cadBounds = new WeakMap<THREE.Mesh, CachedBounds>();

export function isVisible(mesh: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = mesh; node; node = node.parent) if (!node.visible) return false;
  return true;
}

/** Immutable CAD geometry can share its world-space bounds across rectangle and ray queries. */
export function partBounds(mesh: THREE.Mesh, fallback: THREE.Box3): THREE.Box3 {
  const geometry = mesh.geometry;
  if (mesh.userData["cadFace"] !== true || !geometry.boundingBox) return fallback.setFromObject(mesh);
  let cached = cadBounds.get(mesh);
  if (!cached || cached.geometry !== geometry) {
    cached = { geometry, world: mesh.matrixWorld.clone(), box: geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld) };
    cadBounds.set(mesh, cached);
  } else if (!cached.world.equals(mesh.matrixWorld)) {
    cached.world.copy(mesh.matrixWorld);
    cached.box.copy(geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
  }
  return cached.box;
}

/** @entry Return one surface intersection per part, ordered from the pointer's front hit inward. */
export function partsAlongRay(parts: Parts, view: ViewQuery, x: number, y: number) {
  const { camera, viewport, planes } = view;
  if (viewport.width < 1 || viewport.height < 1) return [];
  camera.updateWorldMatrix(true, false);
  const pointer = new THREE.Vector2((x - viewport.left) / viewport.width * 2 - 1,
    1 - (y - viewport.top) / viewport.height * 2);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(pointer, camera);
  const viewPoint = new THREE.Vector3();
  const visiblePoint = (point: THREE.Vector3) => {
    viewPoint.copy(point).project(camera);
    return viewPoint.z >= 0 && viewPoint.z <= 1 && !planes.some(plane => plane.distanceToPoint(point) < -1e-7);
  };
  const cadRay = new CadRay(raycaster.ray, visiblePoint);
  const bounds = new THREE.Box3();
  const hits: THREE.Intersection[] = [];
  const results: { index: number; distance: number; layer: number }[] = [];
  for (const [index, { mesh }] of parts.entries()) {
    if (!isVisible(mesh)) continue;
    mesh.updateWorldMatrix(true, false);
    const isCad = mesh.userData["cadFace"] === true;
    if (isCad && !raycaster.ray.intersectsBox(partBounds(mesh, bounds))) continue;
    let distance = isCad ? cadRay.nearest(mesh) : null;
    if (distance === null) {
      hits.length = 0;
      mesh.raycast(raycaster, hits);
      distance = Infinity;
      for (const hit of hits) if (visiblePoint(hit.point)) distance = Math.min(distance, hit.distance);
    }
    if (Number.isFinite(distance)) results.push({ index, distance, layer: cadLayerDepth(mesh) });
  }
  results.sort((a, b) => {
    const delta = a.distance - b.distance;
    // Keep authored coplanar alternatives in the same priority as the visible pass.
    return Math.abs(delta) < Math.max(1e-7, Math.max(a.distance, b.distance) * 2e-7)
      ? a.layer - b.layer || delta || b.index - a.index : delta;
  });
  return results;
}
