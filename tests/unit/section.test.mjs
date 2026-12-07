import assert from "node:assert/strict";
import { test } from "node:test";
import { Vector2 } from "three";
import { capTriangles, closedSectionMesh, sectionLoops } from "../../src/renderer/geometry/sectionLoops.ts";

function square(size, [ox, oy] = [0, 0]) {
  const corners = [[0, 0], [size, 0], [size, size], [0, size]].map(([x, y]) => new Vector2(x + ox, y + oy));
  return corners.map((corner, i) => [corner, corners[(i + 1) % 4]]);
}

function area([a, b, c]) {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
}

test("a closed square traces one complete loop", () => {
  const result = sectionLoops(square(10), 1e-6);
  assert.equal(result.complete, true);
  assert.equal(result.loops.length, 1);
  assert.equal(result.loops[0].length, 4);
});

test("endpoints within the tolerance weld together", () => {
  const segments = square(10).map(([a, b], i) => i === 0 ? [a, b] : [a.clone().add(new Vector2(1e-9, 0)), b]);
  assert.equal(sectionLoops(segments, 1e-6).complete, true);
});

test("a missing edge leaves the contour open", () => {
  const result = sectionLoops(square(10).slice(0, 3), 1e-6);
  assert.equal(result.complete, false);
  assert.equal(result.loops.length, 0);
  assert.equal(result.segments.length, 3);
});

test("a duplicated tangent segment cancels itself", () => {
  const segments = square(10);
  const result = sectionLoops([...segments, segments[0]], 1e-6);
  assert.equal(result.complete, false);
});

test("capTriangles keeps the hole of a ring", () => {
  const { loops } = sectionLoops([...square(10), ...square(2, [4, 4])], 1e-6);
  assert.equal(loops.length, 2);
  const total = capTriangles(loops).reduce((sum, triangle) => sum + area(triangle), 0);
  assert.ok(Math.abs(total - 96) < 1e-9, `cap area ${total} should be 96`);
});

const CUBE_POSITIONS = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]);
const CUBE_INDICES = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];

test("a consistently wound cube is closed", () => {
  assert.equal(closedSectionMesh({ positions: CUBE_POSITIONS, indices: new Uint32Array(CUBE_INDICES) }), true);
});

test("a cube without one triangle is open", () => {
  const indices = new Uint32Array(CUBE_INDICES.slice(3));
  assert.equal(closedSectionMesh({ positions: CUBE_POSITIONS, indices }), false);
});

test("a cube with one flipped triangle is not closed", () => {
  const indices = new Uint32Array(CUBE_INDICES);
  [indices[1], indices[2]] = [indices[2], indices[1]];
  assert.equal(closedSectionMesh({ positions: CUBE_POSITIONS, indices }), false);
});

test("an empty mesh is not closed", () => {
  assert.equal(closedSectionMesh({ positions: new Float32Array(0), indices: null }), false);
});
