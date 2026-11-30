import type { Point3, SurfacePart } from "../../data/arrays/surface";

/** @entry Probe the original triangle in part-local coordinates. Cell scalars are piecewise constant. */
export function probePressure(part: SurfacePart, triangle: number, point: Point3): number | null {
  const field = part.pressure;
  const count = part.index?.length ?? part.position.length / 3;
  if (!field || !Number.isInteger(triangle) || triangle < 0 || triangle * 3 + 2 >= count) return null;
  if (field.association === "cell") return field.values[triangle];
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
  const wb = Math.max(0, (wu * vv - wv * uv) / area);
  const wc = Math.max(0, (wv * uu - wu * uv) / area);
  const wa = Math.max(0, 1 - wb - wc);
  return (wa * field.values[a] + wb * field.values[b] + wc * field.values[c]) / (wa + wb + wc);
}
