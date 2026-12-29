import type { GeometryCluster, GeometryPlan, GeometryBuildResult } from "../contracts/geometryCluster";
import type { SurfacePart } from "../arrays/surface";

type Request = Extract<GeometryPlan, { kind: "build" }>["request"];
const noFaces = new Uint32Array(0);

/** Cut ordered STL groups once, in vertex units. A solid may span two consecutive views. */
function groupCursor(groups: SurfacePart["groups"]) {
  let cursor = 0;
  return (start: number, end: number) => {
    if (!groups) return undefined;
    const local = [];
    while (cursor < groups.length && groups[cursor].start < end) {
      const group = groups[cursor];
      const last = group.start + group.count;
      const first = Math.max(start, group.start);
      if (first < last) local.push({ name: group.name, start: first - start, count: Math.min(last, end) - first });
      if (last > end) break;
      cursor++;
    }
    return local;
  };
}

/** @entry No vertex scan. The original bounds conservatively enclose each view.
 * Indexed views share the entire vertex table. Face topology stays on the source part. */
export function buildTriangleViews(request: Request, signal: AbortSignal): GeometryBuildResult {
  const { part, sourcePart, maxTriangles } = request;
  const total = (part.index?.length ?? part.position.length / 3) / 3;
  if (!Number.isSafeInteger(maxTriangles) || maxTriangles < 1 || !Number.isInteger(total) || total < 1) {
    return { kind: "error", message: "Invalid triangle view request" };
  }
  const groups = groupCursor(part.groups);
  let clusters: [GeometryCluster, ...GeometryCluster[]] | undefined;
  for (let first = 0; first < total; first += maxTriangles) {
    if (signal.aborted) return { kind: "cancelled" };
    const last = Math.min(first + maxTriangles, total);
    const from = first * 9, to = last * 9;
    const view: GeometryCluster = {
      ...part,
      position: part.index ? part.position : part.position.subarray(from, to),
      normal: part.index ? part.normal : part.normal?.subarray(from, to) ?? null,
      colors: part.index ? part.colors : part.colors?.subarray(from, to),
      index: part.index?.subarray(first * 3, last * 3) ?? null,
      groups: groups(first * 3, last * 3),
      faceRanges: noFaces, faceIds: undefined,
      sources: [{ sourcePart, firstTriangle: first, triangleCount: last - first }]
    };
    if (clusters) clusters.push(view);
    else clusters = [view];
  }
  if (!clusters) return { kind: "error", message: "Missing triangles" };
  return { kind: "ready", clusters };
}
