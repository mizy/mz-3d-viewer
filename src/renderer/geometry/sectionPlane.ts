import * as THREE from "three/webgpu";
import type { FaceSection } from "../../data/catalog/inspectionView";
import { cadFaceSpans } from "./cadFaces";
import type { SurfaceHit } from "./surfaceHit";

/** @entry Anchor a section on the picked CAD triangle in the part's coordinate frame. */
export function faceSectionFromHit(hit: SurfaceHit): FaceSection | null {
  const { mesh, localPoint, triangleIndex, partIndex } = hit;
  if (!localPoint || triangleIndex === null || !cadFaceSpans(mesh.geometry)) return null;
  const index = mesh.geometry.index;
  const first = triangleIndex * 3;
  const corners = [0, 1, 2].map(offset => mesh.getVertexPosition(index ? index.getX(first + offset) : first + offset, new THREE.Vector3()));
  const triangle = new THREE.Triangle(corners[0], corners[1], corners[2]);
  const normal = triangle.getNormal(new THREE.Vector3());
  if (normal.lengthSq() === 0) return null;
  const point = triangle.getPlane(new THREE.Plane()).projectPoint(localPoint, new THREE.Vector3());
  return { part: partIndex, normal: normal.toArray(), point: point.toArray(), offset: 0, reversed: false, enabled: true };
}

/** @entry Move the section with its part and use the model depth along that normal as the slider span. */
export function orientedSectionPlane(section: FaceSection, mesh: THREE.Mesh, bounds: THREE.Box3): THREE.Plane {
  mesh.updateWorldMatrix(true, false);
  const point = new THREE.Vector3(...section.point);
  const normal = new THREE.Vector3(...section.normal).normalize().negate();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(mesh.matrixWorld);
  plane.constant += sectionDepth(plane, bounds) * section.offset;
  return section.reversed ? plane.negate() : plane;
}

export function sectionDepth(plane: THREE.Plane, bounds: THREE.Box3): number {
  const span = bounds.getSize(new THREE.Vector3());
  return Math.abs(plane.normal.x) * span.x + Math.abs(plane.normal.y) * span.y + Math.abs(plane.normal.z) * span.z;
}
