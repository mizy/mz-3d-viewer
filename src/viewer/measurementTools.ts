import { Vector3 } from "three/webgpu";
import { edgeLength, measureCircularEdge, measurePlanes, type CircularMeasure, type PlaneMeasure } from "../interaction/inspection/featureMeasurement";
import type { SurfaceAnchor } from "../interaction/inspection/measurement";
import type { CadPlane } from "../data/arrays/cadFaces";
import type { Point3 } from "../data/arrays/surface";
import { readCadEdge, readCadPlane } from "../renderer/geometry/measurementSources";
import type { SurfaceHit } from "../renderer/geometry/surfaceHit";

export type EdgeReading = { length: number; circle: CircularMeasure | null; markers: SurfaceAnchor[] };
export type PlaneAnchor = { plane: CadPlane; hit: SurfaceHit; marker: SurfaceAnchor };
export type PlaneReading = { value: PlaneMeasure; markers: SurfaceAnchor[] };

function anchor(hit: SurfaceHit, point: Point3): SurfaceAnchor {
  const local = hit.mesh.worldToLocal(new Vector3(...point));
  return { modelId: hit.modelId, partIndex: hit.partIndex, localPoint: local.toArray() };
}

/** @entry Convert a visible CAD edge into a measurable feature and part-local callout points. */
export function measureCadEdge(hit: SurfaceHit): EdgeReading | null {
  const segments = readCadEdge(hit);
  if (!segments.length) return null;
  const length = edgeLength(segments);
  const circle = measureCircularEdge(segments);
  if (!circle) return { length, circle, markers: [anchor(hit, segments[0][0])] };
  const point = hit.localPoint ? hit.mesh.localToWorld(hit.localPoint.clone()) : new Vector3(...segments[0][0]);
  const center = new Vector3(...circle.center), normal = new Vector3(...circle.normal);
  const radial = point.sub(center);
  radial.addScaledVector(normal, -normal.dot(radial));
  if (!radial.lengthSq()) radial.copy(new Vector3(...segments[0][0]).sub(center));
  const rim = radial.setLength(circle.radius).add(center);
  return { length, circle, markers: [anchor(hit, circle.center), anchor(hit, rim.toArray())] };
}

/** @entry Confirm the picked CAD face and anchor its measurement on its supporting plane. */
export function pickCadPlane(hit: SurfaceHit): PlaneAnchor | null {
  const plane = readCadPlane(hit);
  return plane && { plane, hit, marker: anchor(hit, plane.point) };
}

export function measureCadPlanes(first: PlaneAnchor, second: PlaneAnchor): PlaneReading {
  const value = measurePlanes(first.plane, second.plane);
  const markers = value.kind === "normalDistance"
    ? [anchor(first.hit, value.projected), second.marker]
    : [first.marker, second.marker];
  return { value, markers };
}
