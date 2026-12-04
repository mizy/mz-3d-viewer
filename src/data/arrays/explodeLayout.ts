import type { Bounds, Point3 } from "./surface";

export const MAX_EXPLODE = 2;
const axes = [0, 1, 2] as const;
type Axis = typeof axes[number];
type Direction = { axis: Axis; sign: 1 | -1 };
type Part = { box: Bounds; center: Point3; size: Point3; offset: Point3 };
export type ExplodeLayout = { offsets: Point3[]; anchor: number | null; stalled: number };
const zero: Point3 = [0, 0, 0];

function shiftedOverlap(part: Part, other: Part, offset: Point3, ratio: number, gap: number): boolean {
  return axes.every(axis => {
    const motion = (offset[axis] - other.offset[axis]) * ratio;
    return part.box[axis] + motion < other.box[axis + 3] + gap &&
      part.box[axis + 3] + motion > other.box[axis] - gap;
  });
}

function crossesDuringTravel(part: Part, other: Part, offset: Point3, tolerance: number): boolean {
  let enter = 0;
  let leave = MAX_EXPLODE;
  for (const axis of axes) {
    const velocity = offset[axis] - other.offset[axis];
    const low = other.box[axis] + tolerance - part.box[axis + 3];
    const high = other.box[axis + 3] - tolerance - part.box[axis];
    if (low >= high) return false;
    if (Math.abs(velocity) <= tolerance) {
      if (low >= 0 || high <= 0) return false;
      continue;
    }
    const a = low / velocity, b = high / velocity;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter >= leave) return false;
  }
  // An assembled overlap may clear once. A straight relative trajectory cannot
  // re-enter that interval after leaving it.
  return enter > 0 || !shiftedOverlap(part, other, zero, 0, -tolerance);
}

function fits(part: Part, neighbors: readonly Part[], offset: Point3, gap: number): boolean {
  for (const other of neighbors) {
    if (other === part) continue;
    if (shiftedOverlap(part, other, offset, 1, gap) ||
        shiftedOverlap(part, other, offset, MAX_EXPLODE, gap) ||
        crossesDuringTravel(part, other, offset, gap * 0.001)) return false;
  }
  return true;
}

function requiredTravel(part: Part, neighbors: readonly Part[], { axis, sign }: Direction, gap: number): number {
  let required = gap;
  for (const other of neighbors) {
    if (other === part || !shiftedOverlap(part, other, zero, 0, 0)) continue;
    if (axes.some(k => k !== axis && (part.box[k] >= other.box[k + 3] + other.offset[k] + gap ||
        part.box[k + 3] <= other.box[k] + other.offset[k] - gap))) continue;
    const distance = sign > 0 ? other.box[axis + 3] - part.box[axis] : part.box[axis + 3] - other.box[axis];
    required = Math.max(required, distance + sign * other.offset[axis] + gap * 2);
  }
  return required;
}

function directions(part: Part, anchor: Part): Direction[] {
  const options = axes.flatMap<Direction>(axis => [{ axis, sign: 1 }, { axis, sign: -1 }]);
  const distance = ({ axis, sign }: Direction) => sign > 0
    ? anchor.box[axis + 3] - part.box[axis] : part.box[axis + 3] - anchor.box[axis];
  return options.sort((a, b) => {
    const side = (choice: Direction) => choice.sign * (part.center[choice.axis] - anchor.center[choice.axis]) < 0 ? 1 : 0;
    return side(a) - side(b) || distance(a) - distance(b) || b.axis - a.axis;
  });
}

function chooseOffset(part: Part, anchor: Part, neighbors: readonly Part[], span: number, gap: number, limit: number): Point3 {
  const nominal = Math.min(limit, Math.max(span * 0.09, Math.hypot(...part.size) * 0.28));
  let short: Point3 = zero;
  for (const dir of directions(part, anchor)) {
    const minimum = requiredTravel(part, neighbors, dir, gap);
    if (minimum > limit) continue;
    const vector = (distance: number): Point3 => {
      const result: [number, number, number] = [0, 0, 0];
      result[dir.axis] = dir.sign * distance;
      return result;
    };
    const full = vector(Math.max(minimum, nominal));
    if (fits(part, neighbors, full, gap)) return full;
    // Finish testing other axes at normal travel before accepting this shorter exit.
    if (short === zero && minimum < nominal) {
      for (const distance of [(minimum + nominal) / 2, Math.max(minimum, nominal / 4), minimum]) {
        const candidate = vector(distance);
        if (fits(part, neighbors, candidate, gap)) { short = candidate; break; }
      }
    }
  }
  return short;
}

function isArray(parts: readonly Part[], anchor: Part, assembly: Bounds, gap: number): boolean {
  if (parts.length < 4 || parts.some(part => axes.some(axis => Math.abs(part.size[axis] - anchor.size[axis]) >
      Math.max(gap, anchor.size[axis] * 0.02)))) return false;
  const axis = axes.reduce((best, next) => assembly[next + 3] - assembly[next] > assembly[best + 3] - assembly[best] ? next : best);
  const ordered = parts.slice().sort((a, b) => a.box[axis] - b.box[axis]);
  for (let i = 0; i < ordered.length; i++) {
    for (let j = i + 1; j < ordered.length && ordered[j].box[axis] < ordered[i].box[axis + 3]; j++) {
      if (shiftedOverlap(ordered[i], ordered[j], zero, 0, -gap * 0.001)) return false;
    }
  }
  return true;
}

/** @entry Plan stable world-axis offsets from the assembled bounds. Source parts remain untouched. */
export function planExplodeLayout(bounds: readonly Bounds[], assembly: Bounds): ExplodeLayout {
  if (bounds.length < 2) return { offsets: bounds.map(() => zero), anchor: null, stalled: 0 };
  const parts: Part[] = bounds.map(box => ({
    box, center: [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2],
    size: [box[3] - box[0], box[4] - box[1], box[5] - box[2]], offset: zero
  }));
  const span = Math.hypot(assembly[3] - assembly[0], assembly[4] - assembly[1], assembly[5] - assembly[2]);
  const gap = Math.max(span * 0.0005, 1e-9);
  const center = [(assembly[0] + assembly[3]) / 2, (assembly[1] + assembly[4]) / 2, (assembly[2] + assembly[5]) / 2];
  const radius = (part: Part, origin: readonly number[]) =>
    Math.hypot(part.center[0] - origin[0], part.center[1] - origin[1], part.center[2] - origin[2]);
  const limit = Math.max(gap, parts.reduce((max, part) => Math.max(max, radius(part, center)), 0) * 1.8 + span * 0.2275);
  const volume = ({ size: [x, y, z] }: Part) => Math.max(x, gap) * Math.max(y, gap) * Math.max(z, gap);
  const anchor = parts.reduce((largest, part) => volume(part) > volume(largest) ? part : largest);
  if (isArray(parts, anchor, assembly, gap)) {
    // A common scale along each axis keeps repeated rows and columns aligned.
    return { anchor: null, stalled: 0, offsets: parts.map(({ center: [x, y, z] }) =>
      [(x - center[0]) * 0.8, (y - center[1]) * 0.8, (z - center[2]) * 0.8]) };
  }
  const sorted = parts.filter(part => part !== anchor).sort((a, b) => radius(b, anchor.center) - radius(a, anchor.center));
  // Increase spacing on thin axes so layered parts can become readable. On any
  // one axis the same factor applies to all centers, preserving their order.
  const weights = axes.map(axis => Math.min(4, Math.sqrt(span / Math.max(gap, assembly[axis + 3] - assembly[axis]))));
  let largestTravel = gap;
  for (const part of sorted) {
    const [x, y, z] = part.center;
    part.offset = [(x - anchor.center[0]) * weights[0], (y - anchor.center[1]) * weights[1], (z - anchor.center[2]) * weights[2]];
    largestTravel = Math.max(largestTravel, Math.hypot(...part.offset));
  }
  const stretch = Math.min(2.2, limit / largestTravel);
  for (const part of sorted) part.offset = [part.offset[0] * stretch, part.offset[1] * stretch, part.offset[2] * stretch];
  let pending = sorted;
  for (let pass = 0; pending.length && pass < 2; pass++) {
    pending = pending.filter(part => {
      const choice = chooseOffset(part, anchor, parts, span, gap, limit);
      if (choice === zero) return true;
      part.offset = choice;
      return false;
    });
  }
  return { offsets: parts.map(part => part.offset), anchor: parts.indexOf(anchor),
    stalled: sorted.filter(({ offset }) => offset.every(value => value === 0)).length };
}
