import { ShapeUtils, Vector2 } from "three";
import type { SectionMesh } from "./sectionProtocol";

type Segment = readonly [Vector2, Vector2];
type Loop = { points: Vector2[]; area: number; depth: number; parent: Loop | null };

function encloses(points: readonly Vector2[], { x, y }: Vector2): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** @entry Weld intersection endpoints, cancel tangent duplicates and trace closed contours. */
export function sectionLoops(segments: readonly Segment[], tolerance: number): { segments: Segment[]; loops: Vector2[][]; complete: boolean } {
  const points: Vector2[] = [];
  const cells = new Map<string, number[]>();
  function pointId(point: Vector2): number {
    const u = Math.floor(point.x / tolerance), v = Math.floor(point.y / tolerance);
    for (let x = u - 1; x <= u + 1; x++) for (let y = v - 1; y <= v + 1; y++) {
      for (const id of cells.get(`${x},${y}`) ?? []) {
        if (point.distanceToSquared(points[id]) <= tolerance * tolerance) return id;
      }
    }
    const key = `${u},${v}`;
    const cell = cells.get(key) ?? [];
    const id = points.push(point) - 1;
    cell.push(id);
    cells.set(key, cell);
    return id;
  }

  const edges = new Map<string, [number, number]>();
  for (const [first, second] of segments) {
    const a = pointId(first), b = pointId(second);
    if (a === b) continue;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (!edges.delete(key)) edges.set(key, [a, b]);
  }
  const adjacency = new Map<number, number[]>();
  for (const [a, b] of edges.values()) {
    const first = adjacency.get(a) ?? [], second = adjacency.get(b) ?? [];
    first.push(b);
    second.push(a);
    adjacency.set(a, first);
    adjacency.set(b, second);
  }
  const welded = Array.from(edges.values(), ([a, b]): Segment => [points[a], points[b]]);
  if (Array.from(adjacency.values()).some(neighbors => neighbors.length !== 2)) {
    return { segments: welded, loops: [], complete: false };
  }
  const used = new Set<number>();
  const loops: Vector2[][] = [];
  for (const first of adjacency.keys()) {
    if (used.has(first)) continue;
    let previous = -1, cursor = first;
    const polygon: Vector2[] = [];
    while (!used.has(cursor)) {
      used.add(cursor);
      polygon.push(points[cursor]);
      const [a, b] = adjacency.get(cursor)!;
      [previous, cursor] = [cursor, a === previous ? b : a];
    }
    if (cursor !== first) return { segments: welded, loops: [], complete: false };
    if (polygon.length >= 3 && Math.abs(ShapeUtils.area(polygon)) > tolerance ** 2) loops.push(polygon);
  }
  return { segments: welded, loops, complete: true };
}

/** @entry Triangulate the material region, retaining holes and nested islands. */
export function capTriangles(loops: Vector2[][]): Vector2[][] {
  const sorted: Loop[] = loops.map(points => ({ points, area: Math.abs(ShapeUtils.area(points)), depth: 0, parent: null }))
    .sort((a, b) => b.area - a.area);
  for (const [i, loop] of sorted.entries()) {
    for (let j = i - 1; j >= 0; j--) {
      if (!encloses(sorted[j].points, loop.points[0])) continue;
      loop.parent = sorted[j];
      loop.depth = sorted[j].depth + 1;
      break;
    }
  }
  return sorted.flatMap(outer => {
    if (outer.depth % 2) return [];
    const holes = sorted.filter(loop => loop.parent === outer).map(loop => loop.points);
    const vertices = outer.points.concat(...holes);
    return ShapeUtils.triangulateShape(outer.points, holes).map(triangle => triangle.map(index => vertices[index]));
  });
}

/** Classify surfaces without a cached CAD topology result, including closed tessellated mesh files. */
export function closedSectionMesh({ positions, indices }: SectionMesh): boolean {
  const count = positions.length / 3;
  if (!count || count >= 2 ** 26) return false;
  const stride = count + 1;
  const ids = new Uint32Array(count);
  const points = new Map<string, number>();
  function vertexId(i: number): number {
    if (ids[i]) return ids[i];
    const offset = i * 3;
    const key = `${positions[offset]},${positions[offset + 1]},${positions[offset + 2]}`;
    let id = points.get(key);
    if (id === undefined) points.set(key, id = points.size + 1);
    return ids[i] = id;
  }
  const edges = new Map<number, number>();
  function edge(a: number, b: number): boolean {
    const key = Math.min(a, b) * stride + Math.max(a, b);
    const prior = edges.get(key);
    if (prior === a) return false;
    if (prior !== undefined) edges.delete(key);
    else edges.set(key, a);
    return true;
  }
  const length = indices?.length ?? count;
  for (let i = 0; i + 2 < length; i += 3) {
    const a = vertexId(indices?.[i] ?? i);
    const b = vertexId(indices?.[i + 1] ?? i + 1);
    const c = vertexId(indices?.[i + 2] ?? i + 2);
    if (a === b || b === c || a === c) continue;
    if (!edge(a, b) || !edge(b, c) || !edge(c, a)) return false;
  }
  return edges.size === 0 && length >= 12;
}
