import { planGeometry, type GeometryBuilder, type GeometryCluster, type SurfacePart } from "../../src/data";
import type { GeometryApi, GeometryChunk, SurfaceCluster } from "../../src/lib";
import type { GeometryCluster as SdkSnapshot } from "../../src/lib/data";

declare const snapshot: SdkSnapshot;
declare const cluster: GeometryCluster;
declare const mesh: SurfacePart & { prism?: never; sources?: never };
declare const build: GeometryBuilder;
declare const signal: AbortSignal;

snapshot.prism.bodyId.toUpperCase();
planGeometry({ kind: "cluster", cluster: snapshot });
const plan = planGeometry({ kind: "mesh", part: mesh, sourcePart: 0, maxTriangles: 16 });
if (plan.kind === "build") {
  void build(plan.request, signal);
  // @ts-expect-error The owner must supply a cancellation signal.
  void build(plan.request);
}
// @ts-expect-error A cluster cannot re-enter the mesh path.
planGeometry({ kind: "mesh", part: cluster, sourcePart: 0, maxTriangles: 16 });
// @ts-expect-error A mesh without provenance is not a cluster.
planGeometry({ kind: "cluster", cluster: mesh });
// @ts-expect-error The builder accepts only unclustered mesh requests.
void build({ kind: "cluster", cluster }, signal);
// @ts-expect-error A successful build must supply at least one cluster.
const empty: Awaited<ReturnType<GeometryBuilder>> = { kind: "ready", clusters: [] };
void empty;

declare const api: GeometryApi;
const surface: SurfaceCluster = cluster;
const chunk: GeometryChunk = { kind: "mesh", cluster: surface };
api.add(chunk).dispose();
const stream = api.add(async function* (abort) {
  abort.throwIfAborted();
  yield chunk;
  yield { kind: "points", bounds: cluster.bounds, positions: cluster.position };
});
void stream.ready;
// @ts-expect-error A raw surface has no source mapping.
api.add({ kind: "mesh", cluster: mesh });
// @ts-expect-error A Gaussian page must carry kernels.
api.add({ kind: "gaussian", bounds: cluster.bounds, positions: cluster.position });
// @ts-expect-error A stream must return an asynchronous iterable.
api.add(async () => chunk);
