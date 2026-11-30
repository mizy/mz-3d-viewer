import type { Point3, SurfacePart } from "../../data/arrays/surface";

/** @entry Sample a source triangle. Validate off-surface coordinates for external queries; GPU picks already supply a hit. */
export function probePressure(part: SurfacePart, triangle: number, point: Point3, requireOnSurface = false): number | null {
  const field = part.pressure;
  const count = part.index?.length ?? part.position.length / 3;
  if (!field || !Number.isInteger(triangle) || triangle < 0 || triangle * 3 + 2 >= count) return null;
  if (!requireOnSurface && field.association === "cell") return field.values[triangle];
  const offset = triangle * 3;
  const a = part.index?.[offset] ?? offset;
  const b = part.index?.[offset + 1] ?? offset + 1;
  const c = part.index?.[offset + 2] ?? offset + 2;
  const positions = part.position;
  let uu = 0, uv = 0, vv = 0, wu = 0, wv = 0;
  for (let axis = 0; axis < 3; axis++) {
    const origin = positions[3 * a + axis];
    const u = positions[3 * b + axis] - origin;
    const v = positions[3 * c + axis] - origin;
    const w = point[axis] - origin;
    uu += u * u;
    uv += u * v;
    vv += v * v;
    wu += w * u;
    wv += w * v;
  }
  const area = uu * vv - uv * uv;
  if (!(area > Number.EPSILON * uu * vv)) return null;
  const bWeight = (wu * vv - wv * uv) / area;
  const cWeight = (wv * uu - wu * uv) / area;
  if (requireOnSurface) {
    // A screen pick supplies a known hit. External model tools can supply arbitrary coordinates.
    const tolerance = 1e-6;
    if (Math.min(bWeight, cWeight, 1 - bWeight - cWeight) < -tolerance) return null;
    const maxDistance = tolerance * Math.sqrt(Math.max(uu, vv));
    for (let axis = 0; axis < 3; axis++) {
      const origin = positions[3 * a + axis];
      const projected = origin + bWeight * (positions[3 * b + axis] - origin) + cWeight * (positions[3 * c + axis] - origin);
      if (Math.abs(point[axis] - projected) > maxDistance) return null;
    }
    if (field.association === "cell") return field.values[triangle];
  }
  const wb = Math.max(0, bWeight);
  const wc = Math.max(0, cWeight);
  const wa = Math.max(0, 1 - wb - wc);
  return (wa * field.values[a] + wb * field.values[b] + wc * field.values[c]) / (wa + wb + wc);
}
