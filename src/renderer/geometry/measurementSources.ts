import * as THREE from "three/webgpu";
import type { CadEdgeSegment, CadPlane } from "../../data/arrays/cadFaces";
import { cadFaceAt } from "./cadFaces";
import { edgeSourceMesh } from "./buildEdges";
import type { SurfaceHit } from "./surfaceHit";

/** @entry Sample the full picked CAD edge in world units without relying on its screen-space stroke. */
export function readCadEdge(hit: SurfaceHit): CadEdgeSegment[] {
  const edge = hit.edge;
  if (!edge || edgeSourceMesh(edge.line) !== hit.mesh) return [];
  const geometry = edge.line.geometry;
  const start = geometry.getAttribute("instanceStart"), end = geometry.getAttribute("instanceEnd");
  const point = new THREE.Vector3();
  hit.mesh.updateWorldMatrix(true, false);
  const matrix = hit.mesh.matrixWorld;
  const segments: CadEdgeSegment[] = [];
  for (let i = edge.start; i < edge.start + edge.count; i++) {
    const a = point.fromBufferAttribute(start, i).applyMatrix4(matrix).toArray();
    const b = point.fromBufferAttribute(end, i).applyMatrix4(matrix).toArray();
    segments.push([a, b]);
  }
  return segments;
}

/** @entry Confirm a picked CAD face is planar before returning its supporting plane in world space. */
export function readCadPlane(hit: SurfaceHit): CadPlane | null {
  const { mesh, triangleIndex, localPoint } = hit;
  const geometry = mesh.geometry;
  const face = cadFaceAt(geometry, triangleIndex);
  if (!face || triangleIndex === null || !localPoint) return null;
  const indices = geometry.index;
  const seed = triangleIndex * 3;
  const first = mesh.getVertexPosition(indices?.getX(seed) ?? seed, new THREE.Vector3());
  const second = mesh.getVertexPosition(indices?.getX(seed + 1) ?? seed + 1, new THREE.Vector3());
  const third = mesh.getVertexPosition(indices?.getX(seed + 2) ?? seed + 2, new THREE.Vector3());
  const normals = geometry.getAttribute("normal");
  const normal = new THREE.Vector3();
  if (normals) normal.fromBufferAttribute(normals, indices?.getX(seed) ?? seed).normalize();
  const plane = normal.lengthSq() ? new THREE.Plane().setFromNormalAndCoplanarPoint(normal, first)
    : new THREE.Triangle(first, second, third).getPlane(new THREE.Plane());
  if (plane.normal.lengthSq() === 0) return null;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const tolerance = Math.max(1e-9, Math.max(...bounds.min.toArray().map(Math.abs), ...bounds.max.toArray().map(Math.abs)) * 8e-7);
  const point = new THREE.Vector3();
  for (let i = face.start; i < face.start + face.count; i++) {
    const index = indices?.getX(i) ?? i;
    mesh.getVertexPosition(index, point);
    if (Math.abs(plane.distanceToPoint(point)) > tolerance) return null;
    if (normals) {
      normal.fromBufferAttribute(normals, index).normalize();
      if (Math.abs(plane.normal.dot(normal)) < 1 - 2e-5) return null;
    }
  }
  mesh.updateWorldMatrix(true, false);
  const picked = plane.projectPoint(localPoint, point).applyMatrix4(mesh.matrixWorld);
  const world = plane.applyMatrix4(mesh.matrixWorld);
  return { normal: world.normal.toArray(), point: picked.toArray() };
}
