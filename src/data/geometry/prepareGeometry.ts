import type { SurfacePart } from "../arrays/surface";
import { isPrismSnapshot, type GeometryCluster, type Mesh } from "../contracts/geometryCluster";
import { planGeometry } from "./planGeometry";
import { buildTriangleViews } from "./triangleViews";

function isMesh(part: SurfacePart): part is Mesh {
  return part.prism === undefined && !("sources" in part);
}

function hasSources(part: SurfacePart): part is Exclude<GeometryCluster, { prism: unknown }> {
  if (!("sources" in part) || !Array.isArray(part.sources) || !part.sources.length) return false;
  let count = 0;
  for (const run of part.sources) {
    if (!run || !Number.isSafeInteger(run.sourcePart) || run.sourcePart < 0 ||
        !Number.isSafeInteger(run.firstTriangle) || run.firstTriangle < 0 ||
        !Number.isSafeInteger(run.triangleCount) || run.triangleCount < 1) return false;
    count += run.triangleCount;
  }
  return count * 3 === (part.index?.length ?? part.position.length / 3);
}

/** @entry Preserve source offsets through streamed appends. Replace snapshots at offset zero. */
export function prepareGeometry(parts: readonly SurfacePart[], signal: AbortSignal, offset = 0, maxTriangles = 65536) {
  signal.throwIfAborted();
  return parts.map((part, i): readonly GeometryCluster[] => {
    if (part.prism !== undefined) {
      if (!isPrismSnapshot(part)) throw new TypeError("Invalid Prism snapshot");
      return [part];
    }
    if (!isMesh(part)) {
      if (!hasSources(part)) throw new TypeError("Missing geometry provenance");
      return [part];
    }
    if (!part.position.length && !part.index?.length) return [];
    const plan = planGeometry({ kind: "mesh", part, sourcePart: offset + i, maxTriangles });
    if (plan.kind === "reuse") return [plan.cluster];
    const result = buildTriangleViews(plan.request, signal);
    if (result.kind === "error") throw new Error(result.message);
    if (result.kind === "cancelled") throw signal.reason;
    return result.clusters;
  });
}

/** Submit consecutive borrowed ranges as one original draw, preserving source face numbering. */
export function drawSurface(part: SurfacePart, clusters?: readonly GeometryCluster[]): SurfacePart {
  if (!clusters?.length) return part;
  if (clusters.length === 1) {
    const cluster = clusters[0];
    if (cluster.position !== part.position || cluster.index !== part.index) throw new Error("Incomplete geometry");
    return cluster;
  }
  let next = 0;
  const original = part.index ?? part.position;
  const width = part.index ? 3 : 9;
  let sourcePart: number | undefined;
  for (const cluster of clusters) {
    const run = "sources" in cluster ? cluster.sources[0] : undefined;
    const view = cluster.index ?? cluster.position;
    sourcePart ??= run?.sourcePart;
    if (!run || run.sourcePart !== sourcePart || run.firstTriangle !== next ||
        view.buffer !== original.buffer || view.byteOffset !== original.byteOffset + next * width * original.BYTES_PER_ELEMENT ||
        view.length !== run.triangleCount * width) throw new Error("Non-contiguous geometry");
    next += run.triangleCount;
  }
  if (next * 3 !== (part.index?.length ?? part.position.length / 3)) throw new Error("Incomplete geometry");
  return part;
}

/** CPU consumers can request ordered ranges without making scene creation pay for them.
 * Call only on completed datasets. The source arrays remain owned by the dataset. */
export function deferGeometry(data: { parts: readonly SurfacePart[]; clusters?: readonly (readonly GeometryCluster[])[] }): void {
  if ("clusters" in data) return;
  let cached: ReturnType<typeof prepareGeometry> | undefined;
  Object.defineProperty(data, "clusters", {
    configurable: true,
    get: () => cached ??= prepareGeometry(data.parts, new AbortController().signal)
  });
}
