import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const binary = readFileSync(new URL("../../src/renderer/geometry/spatial.wasm", import.meta.url));
const module = new WebAssembly.Module(binary);

function run(points, source, slots) {
  const kernel = new WebAssembly.Instance(module).exports;
  const count = source?.length ?? points.length / 3;
  const offset = kernel.prepare(points.length / 3, count, !source);
  new Float32Array(kernel.memory.buffer, kernel.positions(), points.length).set(points);
  if (source) new Uint32Array(kernel.memory.buffer, offset, count).set(source);
  const leaves = slots === undefined ? kernel.partition() : kernel.partition_page(slots);
  const memory = kernel.memory.buffer;
  return {
    indices: new Uint32Array(memory, kernel.indices(), count),
    ranges: new Float32Array(memory, kernel.ranges(), leaves * 8)
  };
}

function faces(indices) {
  const result = [];
  for (let i = 0; i < indices.length; i += 3) result.push(indices.slice(i, i + 3).join(","));
  return result.sort();
}

test("Rust packs oriented source triangles once, including duplicates, with conservative bounds", () => {
  const points = Float32Array.from({ length: 2997 }, (_, i) => (i * 71 % 997) - 500);
  const shared = Uint16Array.from({ length: 3000 }, (_, i) => i * 11 % 83);
  for (const source of [null, shared, Uint32Array.from(shared)]) {
    const { indices, ranges } = run(points, source);
    const expected = source ?? Uint32Array.from({ length: 999 }, (_, i) => i);
    assert.deepEqual(faces(indices), faces(expected));
    let cursor = 0;
    for (let b = 0; b < ranges.length; b += 8) {
      const first = ranges[b + 3], end = ranges[b + 7];
      assert.equal(first, cursor);
      assert(end > first && (end - first) % 3 === 0 && end - first <= 384);
      const unique = new Set(indices.subarray(first, end));
      assert(unique.size <= 128);
      for (const vertex of unique) {
        for (let k = 0; k < 3; k++) {
          const x = points[3 * vertex + k];
          assert(ranges[b + k] <= x && x <= ranges[b + 4 + k]);
        }
      }
      cursor = end;
    }
    assert.equal(cursor, expected.length);
  }
});

test("shared vertices allow larger leaves and separated regions stay local", () => {
  const points = Float32Array.from({ length: 128 * 9 }, (_, i) => Math.floor(i / 9) % 2 ? 100 : -100);
  const soup = run(points);
  assert.equal(soup.ranges.length / 8, 4);
  for (let b = 0; b < soup.ranges.length; b += 8) assert.equal(soup.ranges[b], soup.ranges[b + 4]);
  const indexed = run(points, Uint32Array.from({ length: 384 }, (_, i) => i % 3));
  assert.equal(indexed.ranges.length, 8);
});

test("malformed input produces no draw commands", () => {
  const points = new Float32Array(9);
  for (const ids of [[], [0, 1], [0, 1, 3]]) assert.equal(run(points, ids).ranges.length, 0);
  points[0] = Infinity;
  assert.equal(run(points, null).ranges.length, 0);
});

test("Rust page ranges fit the GPU slot budget and preserve oriented triangles", () => {
  const points = Float32Array.from({length: 9009}, (_, i) => i % 71);
  const expected = Uint32Array.from({length: points.length / 3}, (_,i) => i);
  const { indices, ranges } = run(points, null, 32);
  assert.deepEqual(faces(indices), faces(expected));
  assert(ranges.length <= 32 * 8);
  assert.equal(ranges.at(-1), expected.length);
  for (const slots of [0,129]) assert.equal(run(points, null, slots).ranges.length,0);
});
