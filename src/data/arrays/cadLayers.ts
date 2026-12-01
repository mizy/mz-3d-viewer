import type { Bounds, SurfacePart } from "./surface";

const AXES = [0, 1, 2] as const;
/** Allow the rounding of two separately tessellated Float32 surfaces in model coordinates. */
function samePlane(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-7, Math.max(Math.abs(a), Math.abs(b)) * 2 ** -22);
}

function coversSamePanel(a: Bounds, b: Bounds, normal: number): boolean {
  let differentSize = false;
  const thickness = a[normal + 3] - a[normal];
  for (const axis of AXES) {
    if (axis === normal) continue;
    const sizeA = a[axis + 3] - a[axis], sizeB = b[axis + 3] - b[axis];
    const span = Math.max(sizeA, sizeB);
    const overlap = Math.min(a[axis + 3], b[axis + 3]) - Math.max(a[axis], b[axis]);
    if (overlap < span * 0.75 || thickness > span * 0.2) return false;
    differentSize ||= Math.abs(sizeA - sizeB) > span * 0.02;
  }
  return differentSize;
}

function planarBoundary(part: SurfacePart, axis: number, coordinate: number): boolean {
  const { position, normal, index } = part;
  if (!normal || !index) return false;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3 + axis, b = index[i + 1] * 3 + axis, c = index[i + 2] * 3 + axis;
    if (Math.abs(normal[a]) > 0.9999 && Math.abs(normal[b]) > 0.9999 && Math.abs(normal[c]) > 0.9999 &&
        samePlane(position[a], coordinate) && samePlane(position[b], coordinate) && samePlane(position[c], coordinate)) return true;
  }
  return false;
}

/** @entry Identify overlapping, axis-aligned CAD layers with coincident depth spans.
 * Sort by depth per axis to avoid scanning every pair in ordinary assemblies. Check actual
 * tessellated planar boundaries before assigning priority between substantial overlaps.
 */
export function cadLayerRanks(parts: readonly SurfacePart[]): ReadonlyMap<number, number> {
  const behind = new Map<number, Set<number>>();
  for (const axis of AXES) {
    const surfaces = parts.map((part, id) => ({ part, id })).filter(({ part }) =>
      part.faceRanges.length && !samePlane(part.bounds[axis], part.bounds[axis + 3])
    ).sort((a, b) => a.part.bounds[axis] - b.part.bounds[axis]);
    const caps = new Map<number, number>();
    const capMask = ({ part, id }: (typeof surfaces)[number]) => {
      const cached = caps.get(id);
      if (cached !== undefined) return cached;
      const result = Number(planarBoundary(part, axis, part.bounds[axis])) |
        (Number(planarBoundary(part, axis, part.bounds[axis + 3])) << 1);
      caps.set(id, result);
      return result;
    };
    for (const [i, a] of surfaces.entries()) {
      for (let j = i + 1; j < surfaces.length; j++) {
        const b = surfaces[j];
        if (!samePlane(a.part.bounds[axis], b.part.bounds[axis])) break;
        if (!samePlane(a.part.bounds[axis + 3], b.part.bounds[axis + 3]) ||
            !coversSamePanel(a.part.bounds, b.part.bounds, axis)) continue;
        const nameA = a.part.assemblyPath?.at(-1)?.name ?? a.part.name;
        const nameB = b.part.assemblyPath?.at(-1)?.name ?? b.part.name;
        if (nameA === nameB) continue;
        if (!a.part.colors && !b.part.colors && a.part.color.every((value, channel) => value === b.part.color[channel])) continue;
        if (!(capMask(a) & capMask(b))) continue;
        const lower = Math.min(a.id, b.id), higher = Math.max(a.id, b.id);
        if (!behind.has(lower)) behind.set(lower, new Set());
        behind.get(lower)!.add(higher);
      }
    }
  }
  const ranks = new Map<number, number>();
  for (const id of [...behind.keys()].sort((a, b) => b - a)) {
    let rank = 0;
    for (const next of behind.get(id)!) rank = Math.max(rank, 1 + (ranks.get(next) ?? 0));
    ranks.set(id, rank);
  }
  return ranks;
}
