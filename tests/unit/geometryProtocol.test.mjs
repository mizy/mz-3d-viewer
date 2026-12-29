import assert from "node:assert/strict";
import { test } from "node:test";
import { isPrismSnapshot } from "../../src/data/contracts/geometryCluster.ts";
import { planGeometry } from "../../src/data/geometry/planGeometry.ts";

function mesh() {
  return {
    name: "primitive", position: new Float32Array(9), normal: null, index: null,
    faceRanges: new Uint32Array(), bounds: [0, 0, 0, 1, 1, 0], color: [1, 1, 1]
  };
}
const request = part => ({ kind: "mesh", part, maxTriangles: 1, sourcePart: 7 });

test("existing Prism snapshots retain object, progress and 64-bit topology without a budget", () => {
  const cluster = {
    ...mesh(), index: Uint32Array.of(0, 1, 2), normal: new Float32Array(9),
    faceIds: BigUint64Array.of(2n ** 60n + 1n), faceRanges: Uint32Array.of(0, 3),
    prism: { version: 1, bodyId: "1152921504606846977", instanceId: 0, clusterCount: 1, total: 3 }
  };
  assert.ok(isPrismSnapshot(cluster));
  const plan = planGeometry({ kind: "cluster", cluster });
  assert.equal(plan.kind, "reuse");
  assert.equal(plan.cluster, cluster);
  assert.throws(() => planGeometry(request(cluster)), /unclustered/);
  assert.equal(isPrismSnapshot({ ...cluster, faceIds: undefined }), false);
});

test("indexed and non-indexed primitives at budget reuse buffers and can re-enter unchanged", () => {
  for (const index of [null, Uint16Array.of(0, 1, 2), Uint32Array.of(0, 1, 2)]) {
    const part = { ...mesh(), index, instanceMatrices: new Float32Array(16) };
    const { kind, cluster } = planGeometry(request(part));
    assert.equal(kind, "reuse");
    assert.deepEqual(cluster.sources, [{ sourcePart: 7, firstTriangle: 0, triangleCount: 1 }]);
    for (const key of Object.keys(part)) assert.equal(cluster[key], part[key]);
    assert.equal(planGeometry({ kind: "cluster", cluster }).cluster, cluster);
    assert.throws(() => planGeometry(request(cluster)), /unclustered/);
  }
});

test("only a mesh over budget requests work and invalid metadata never schedules a build", () => {
  for (const attrs of [{ position: new Float32Array(18) }, { index: Uint16Array.of(0,1,2,2,1,0) }]) {
    const input = request({ ...mesh(), ...attrs });
    const plan = planGeometry(input);
    assert.equal(plan.kind, "build");
    assert.equal(plan.request, input);
  }
  for (const fields of [{ sourcePart: -1 }, { maxTriangles: 0 }, { maxTriangles: 1.5 }]) {
    assert.throws(() => planGeometry({ ...request(mesh()), ...fields }), RangeError);
  }
  assert.throws(() => planGeometry(request({ ...mesh(), index: Uint16Array.of(0,1) })), RangeError);
});

// Match bundler resolution for the geometry module's extensionless local TypeScript imports.
async function geometryModule() {
  const { registerHooks } = await import("node:module");
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return next(specifier.startsWith(".") && !specifier.endsWith(".ts") ? specifier + ".ts" : specifier, context);
    }
  });
  try {
    return await import("../../src/data/geometry/prepareGeometry.ts");
  } finally {
    hooks.deregister();
  }
}
const { prepareGeometry, drawSurface, deferGeometry } = await geometryModule();
const signal = new AbortController().signal;

test("GLB uses contiguous typed index views, retains instances and coalesces only intact ranges", () => {
  for (const Type of [Uint16Array, Uint32Array]) {
    const index = new Type(21).subarray(3);
    const part = { ...mesh(), index, instanceMatrices: new Float32Array(32) };
    const [views] = prepareGeometry([part], signal, 9, 4);
    assert.deepEqual(views.map(c => c.index.length), [12, 6]);
    assert.equal(views[1].index.byteOffset, index.byteOffset + 12 * Type.BYTES_PER_ELEMENT);
    assert.equal(views[1].index.buffer, index.buffer);
    assert.equal(views[1].position, part.position);
    assert.equal(views[1].instanceMatrices, part.instanceMatrices);
    assert.deepEqual(views[1].sources, [{ sourcePart: 9, firstTriangle: 4, triangleCount: 2 }]);
    assert.equal(drawSurface(part, views), part);
    assert.throws(() => drawSurface(part, views.toReversed()), /Non-contiguous/);
    assert.equal(prepareGeometry(views, signal, 0, 1)[0][0], views[0]);
  }
});

test("STL shares vertex attributes, splits solid ranges and preserves the source draw", () => {
  const part = { ...mesh(), position: new Float32Array(45), normal: new Float32Array(45),
    colors: new Float32Array(45), groups: [{ name: "left", start: 0, count: 9 }, { name: "right", start: 9, count: 6 }] };
  const [views] = prepareGeometry([part], signal, 0, 2);
  assert.deepEqual(views.map(v => v.position.length), [18, 18, 9]);
  for (const key of ["position", "normal", "colors"]) {
    assert.equal(views[2][key].buffer, part[key].buffer);
    assert.equal(views[2][key].byteOffset, 36 * 4);
  }
  assert.deepEqual(views[1].groups, [{ name: "left", start: 0, count: 3 }, { name: "right", start: 3, count: 3 }]);
  assert.equal(drawSurface(part, views), part);
  assert.throws(() => drawSurface(part, views.slice(0, 2)), /Incomplete/);
});

test("invalid clusters never fall through to mesh splitting and abort preserves reason", () => {
  assert.throws(() => prepareGeometry([{ ...mesh(), prism: {} }], signal), /Invalid Prism/);
  assert.throws(() => prepareGeometry([{ ...mesh(), sources: [{}] }], signal), /provenance/);
  const reason = new Error("stop import");
  assert.throws(() => prepareGeometry([mesh()], AbortSignal.abort(reason)), e => e === reason);
});

test("direct geometry does no work until a CPU consumer asks for ranges", () => {
  let reads = 0;
  const data = { get parts() { reads++; return [mesh()]; } };
  deferGeometry(data);
  deferGeometry(data);
  assert.equal(reads, 0);
  const views = data.clusters;
  assert.equal(data.clusters, views);
  assert.equal(reads, 1);
  assert.equal(views[0].length, 1);
  const native = { parts: [], clusters: views };
  deferGeometry(native);
  assert.equal(native.clusters, views);
});

test("a shared bounds hierarchy refits transforms, prunes whole subtrees and reuses removed slots", async () => {
  const { SpatialIndex } = await import("../../src/data/geometry/spatialIndex.ts");
  const index = new SpatialIndex();
  const keys = Array.from({ length: 64 }, () => ({}));
  for (const [i, key] of keys.entries()) index.set(key, [i,0,0,i+1,1,1]);
  const found = new Set();
  let visited = 0;
  const query = () => {
    visited = 0;
    found.clear();
    index.query(b => { visited++; return b[0] <= 2 && b[3] >= 0; }, key => found.add(key));
  };
  query();
  assert.deepEqual([...found],keys.slice(0,3));
  assert(visited < 32);
  index.set(keys[5], [0,0,0,1,1,1]);
  index.delete(keys[2]);
  index.set(keys[40], [0,0,0,1,1,1]);
  const extra = {};
  index.set(extra, [1,0,0,2,1,1]);
  query();
  assert.deepEqual(found,new Set([keys[0],keys[1],keys[5],keys[40],extra]));
  assert.throws(() => index.set({}, [0,0,2,1,1,0]), RangeError);
  assert.throws(() => index.set({}, [0,0,NaN,1,1,1]), RangeError);
  for (const key of [...keys,extra]) index.delete(key);
  query();
  assert.equal(index.size,0);
  assert.equal(visited,0);
});

test("source validation distinguishes original cluster, point and Gaussian layouts without detaching", async () => {
  const { registerHooks } = await import("node:module");
  const hooks = registerHooks({ resolve(id, context, next) {
    return next(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id, context);
  } });
  const { validateChunk } = await import("../../src/data/geometry/geometrySource.ts").finally(() => hooks.deregister());
  const signal = new AbortController().signal;
  const positions = new Float32Array(6);
  const bounds = mesh().bounds;
  const points = { kind:"points", positions, bounds };
  assert.equal(validateChunk(points,signal).bytes, positions.byteLength);
  assert.throws(() => validateChunk({...points, colors:new Float32Array(3)},signal));
  assert.throws(() => validateChunk(points, AbortSignal.abort()), {name:"AbortError"});
  const cluster = planGeometry(request(mesh())).cluster;
  assert.equal(validateChunk({kind:"mesh", cluster},signal).bytes,36);
  assert.throws(() => validateChunk({kind:"mesh", cluster:{...cluster,index:Uint16Array.of(0,1,3)}},signal), /outside/);
  assert.throws(() => validateChunk({kind:"mesh", cluster:mesh()},signal));
  const kernels = Float32Array.of(0,0,0,0.1,1,0,0,0.2,1,0,0,3);
  const splat = {kind:"gaussian", bounds, kernels};
  assert(validateChunk(splat,signal).bytes > kernels.byteLength);
  assert.throws(() => validateChunk({...splat,kernels:new Float32Array(4097 * 12)},signal));
  kernels[3] = -1;
  assert.throws(() => validateChunk(splat,signal));
  assert.equal(positions.byteLength,24);
});
