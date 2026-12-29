import type { ClusterProgress, SurfacePart } from "../arrays/surface";

/** One or more contiguous packets assembled for the same body. Indices are local to this snapshot. */
export type PrismSnapshot = SurfacePart & Readonly<{
  prism: ClusterProgress;
  faceIds: BigUint64Array;
  index: Uint32Array;
  normal: Float32Array;
}>;

export function isPrismSnapshot(part: SurfacePart): part is PrismSnapshot {
  const id = part.prism;
  return !!id && id.version === 1 && id.instanceId === 0 && /^\d+$/.test(id.bodyId) &&
    Number.isSafeInteger(id.clusterCount) && id.clusterCount > 0 && Number.isSafeInteger(id.total) &&
    id.clusterCount <= id.total && part.index instanceof Uint32Array && part.index.length > 0 &&
    part.index.length % 3 === 0 && part.normal instanceof Float32Array && part.position.length === part.normal.length &&
    part.faceIds instanceof BigUint64Array && part.faceIds.length > 0 && part.faceIds.length * 2 === part.faceRanges.length;
}

/** Runs are in output order. Each addresses consecutive triangles of one source primitive. */
type SourceRun = Readonly<{ sourcePart: number; firstTriangle: number; triangleCount: number }>;
export type Mesh = SurfacePart & Readonly<{ prism?: never; sources?: never }>;

export type GeometryCluster = PrismSnapshot | (SurfacePart & Readonly<{
  prism?: never;
  sources: readonly [SourceRun, ...SourceRun[]];
}>);

type MeshRequest = Readonly<{ kind: "mesh"; part: Mesh; sourcePart: number; maxTriangles: number }>;
export type GeometryInput = Readonly<{ kind: "cluster"; cluster: GeometryCluster }> | MeshRequest;
export type GeometryPlan =
  | Readonly<{ kind: "reuse"; cluster: GeometryCluster }>
  | Readonly<{ kind: "build"; request: MeshRequest }>;

/** Borrow input until settlement. The session owns successful output. No transfer of borrowed buffers. */
export type GeometryBuilder = (request: MeshRequest, signal: AbortSignal) => GeometryBuildResult | Promise<GeometryBuildResult>;
export type GeometryBuildResult =
  | Readonly<{ kind: "ready"; clusters: readonly [GeometryCluster, ...GeometryCluster[]] }>
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "error"; message: string }>;
