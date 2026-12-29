import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three/webgpu";
import { splitOversized } from "../../src/renderer/geometry/bufferPages.ts";
import { allocateTriangles } from "../../src/renderer/geometry/sceneBudget.ts";
import { PageResidency } from "../../src/renderer/geometry/pageResidency.ts";
import { PageQueue } from "../../src/renderer/geometry/pageQueue.ts";

test("device limits split triangles without replacing the body or losing indexed attributes", () => {
  for (const indexed of [false, true]) {
    const mesh = new THREE.Mesh();
    const original = mesh.geometry;
    const points = Float32Array.from({ length: 27 }, (_, i) => i);
    original.setAttribute("position", new THREE.BufferAttribute(points, 3));
    if (indexed) original.setIndex([8, 0, 1, 6, 1, 2, 4, 3, 7]);
    assert.equal(splitOversized(mesh, 108), undefined);
    const draw = splitOversized(mesh, 72);
    assert.equal(draw.pages.length, 2);
    assert.deepEqual(draw.pages.map(p => p.attributes.position.count), [6,3]);
    const expected = indexed ? [...original.index.array].flatMap(i => [...points.slice(i*3,i*3+3)]) : [...points];
    assert.deepEqual(draw.pages.flatMap(p => [...p.attributes.position.array]), expected);
    draw.begin(0);
    assert.equal(mesh.layers.mask, 0);
    draw.end();
    assert.equal(mesh.layers.mask, 1);
    draw.begin();
    assert.equal(mesh.children.length, 1);
    draw.dispose();
    assert.equal(mesh.children.length, 0);
    assert.equal(mesh.geometry, original);
    assert.throws(() => splitOversized(mesh, 32), /triangle/);
  }
});

test("fixed costs are preserved, remaining motion budget is proportional", () => {
  assert.deepEqual(allocateTriangles([100,10000,20000], 3100), [100,1000,2000]);
  assert.deepEqual(allocateTriangles([100,200], 10), [100,200]);
  assert.deepEqual(allocateTriangles([5000,6000], 1_000_000), [5000,6000]);
  assert.throws(() => allocateTriangles([NaN], 1_000_000));
});

test("uploads are amortized and only unpinned pages are evicted", () => {
  const cache = new PageResidency();
  const budget = { residentBytes: 10, uploadBytes: 6 };
  const a = {}, b = {}, c = {};
  const released = [];
  cache.begin(budget);
  assert(cache.admit(a,6,()=>released.push(a)));
  assert(!cache.admit(b,5,()=>released.push(b)));
  assert(cache.deferred);
  cache.begin(budget);
  assert(cache.admit(b,5,()=>released.push(b)));
  cache.trim();
  assert.deepEqual(released,[a]);
  cache.begin({ ...budget, uploadBytes: Infinity });
  assert(cache.admit(c,20,()=>released.push(c)));
  cache.trim();
  assert.deepEqual(released,[a,b]);
  cache.forget(c);
  assert.equal(cache.bytes,0);
});

test("the viewport caps workers across models and drops late results after removal", t => {
  const active = new Set();
  const previous = globalThis.Worker;
  t.after(() => { if (previous) globalThis.Worker = previous; else delete globalThis.Worker; });
  globalThis.Worker = class {
    constructor() { active.add(this); }
    postMessage() {}
    terminate() { active.delete(this); }
  };
  const queue = new PageQueue();
  let done = 0;
  const job = { request: () => ({ positions: new Float32Array(9) }), complete: () => done++ };
  const cancel = queue.add([job,job,job]);
  const late = [...active];
  const close = queue.add([job]);
  assert.equal(active.size,2);
  cancel();
  assert.equal(active.size,1);
  late[0].onmessage({data:{}});
  assert.equal(done,0);
  [...active][0].onmessage({data:{}});
  assert.equal(done,1);
  close();
  assert.equal(active.size,0);
});

test("worker remaps sparse u16 and u32 pages without touching the original vertex table", async () => {
  const { compactPage } = await import("../../src/renderer/geometry/indexedPage.ts");
  const positions = Float32Array.from({ length: 18 }, (_, i) => i);
  const normals = positions.map(x => -x);
  for (const Type of [Uint16Array, Uint32Array]) {
    const index = Type.of(4, 2, 3, 2, 4, 0);
    const page = compactPage({ positions, normals }, index);
    assert.deepEqual([...page.full], [0,1,2,1,0,3]);
    assert.deepEqual([...page.full.map(id => page.source[id])], [...index]);
    assert.deepEqual([...page.positions.slice(0,3)], [12,13,14]);
    assert.deepEqual([...page.normals.slice(0,3)], [-12,-13,-14]);
    assert.equal(positions.length,18);
  }
  assert.throws(() => compactPage({positions}, Uint32Array.of(0,1,6)), /outside/);
  assert.throws(() => compactPage({positions}, Uint32Array.of(0,1)), /Invalid/);
});
