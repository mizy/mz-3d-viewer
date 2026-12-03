import type { CadEdgeSegment, CadPlane } from "../../data/arrays/cadFaces";
import type { Point3 } from "../../data/arrays/surface";

export type CircularMeasure = Readonly<{ center: Point3; normal: Point3; radius: number; span: number; residual: number }>;
export type PlaneMeasure = { kind: "normalDistance"; length: number; projected: Point3 } | { kind: "planeAngle"; degrees: number };

const subtract = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point3, b: Point3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point3, b: Point3): Point3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
];
const scale = (vector: Point3, length: number): Point3 => [vector[0] * length, vector[1] * length, vector[2] * length];
const add = (a: Point3, b: Point3): Point3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export function edgeLength(segments: readonly CadEdgeSegment[]): number {
  let length = 0;
  for (const [a, b] of segments) length += Math.hypot(...subtract(a, b));
  return length;
}

function circleFrame(points: readonly Point3[]) {
  const origin = points[0];
  let chord: Point3 = [0, 0, 0], extentSquared = 0;
  for (const point of points) {
    const offset = subtract(point, origin);
    const distance = dot(offset, offset);
    if (distance > extentSquared) { chord = offset; extentSquared = distance; }
  }
  if (!extentSquared) return null;
  let perpendicular: Point3 = [0, 0, 0], areaSquared = 0;
  for (const point of points) {
    const axis = cross(chord, subtract(point, origin));
    const area = dot(axis, axis);
    if (area > areaSquared) { perpendicular = axis; areaSquared = area; }
  }
  if (areaSquared < extentSquared ** 2 * 0.0001) return null;
  const extent = Math.sqrt(extentSquared);
  const normal = scale(perpendicular, 1 / Math.sqrt(areaSquared));
  const x = scale(chord, 1 / extent);
  return { origin, normal, x, y: cross(normal, x), extent };
}

function fitCenter(points: readonly (readonly [number, number])[]): [number, number] | null {
  let sx = 0, sy = 0;
  for (const [x, y] of points) { sx += x; sy += y; }
  const mx = sx / points.length, my = sy / points.length;
  let xx = 0, yy = 0, xy = 0, xq = 0, yq = 0;
  for (const [u, v] of points) {
    const x = u - mx, y = v - my, q = x * x + y * y;
    xx += x * x;
    yy += y * y;
    xy += x * y;
    xq += x * q;
    yq += y * q;
  }
  const determinant = xx * yy - xy * xy;
  if (determinant <= (xx + yy) ** 2 * 1e-8) return null;
  return [mx + (xq * yy - yq * xy) / (2 * determinant), my + (yq * xx - xq * xy) / (2 * determinant)];
}

/** @entry Fit a circular feature only when the tessellated arc supplies enough planar, consistent evidence. */
export function measureCircularEdge(segments: readonly CadEdgeSegment[]): CircularMeasure | null {
  if (segments.length < 4) return null;
  const unique = new Map<string, Point3>();
  let coordinate = 0;
  for (const segment of segments) for (const point of segment) {
    unique.set(point.join(","), point);
    coordinate = Math.max(coordinate, Math.abs(point[0]), Math.abs(point[1]), Math.abs(point[2]));
  }
  if (unique.size < 5) return null;
  const points = [...unique.values()];
  const frame = circleFrame(points);
  if (!frame) return null;
  const { origin, normal, x, y, extent } = frame;
  // Vertex coordinates are Float32 before world transformation. Allow their rounding and a small relative fit error.
  const tolerance = Math.max(1e-9, coordinate * 4e-7, extent * 2e-5);
  const offsets = points.map(point => subtract(point, origin));
  if (offsets.some(point => Math.abs(dot(point, normal)) > tolerance)) return null;
  const planar = offsets.map(point => [dot(x, point) / extent, dot(y, point) / extent] as const);
  const fit = fitCenter(planar);
  if (!fit) return null;
  const [cx, cy] = fit;
  const radii = planar.map(([u, v]) => Math.hypot(u - cx, v - cy) * extent);
  const radius = radii.reduce((total, r) => total + r, 0) / radii.length;
  let residual = 0;
  for (const r of radii) residual = Math.max(residual, Math.abs(radius - r));
  if (!Number.isFinite(radius) || radius <= tolerance || residual > tolerance) return null;
  const center = add(origin, add(scale(x, cx * extent), scale(y, cy * extent)));
  let span = 0;
  for (const [a, b] of segments) {
    const u = subtract(a, center), v = subtract(b, center);
    span += Math.atan2(Math.hypot(...cross(u, v)), dot(u, v));
  }
  if (span < Math.PI / 4 || span > 2 * Math.PI + 1e-4) return null;
  return { center, normal, radius, span, residual };
}

/** @entry Measure the supporting planes of two confirmed planar faces. */
export function measurePlanes(first: CadPlane, second: CadPlane): PlaneMeasure {
  const sin = Math.hypot(...cross(first.normal, second.normal));
  const cos = Math.abs(dot(first.normal, second.normal));
  if (sin > 1e-5) return { kind: "planeAngle", degrees: Math.atan2(sin, cos) * 180 / Math.PI };
  const distance = dot(subtract(second.point, first.point), first.normal);
  return { kind: "normalDistance", length: Math.abs(distance), projected: subtract(second.point, scale(first.normal, distance)) };
}
