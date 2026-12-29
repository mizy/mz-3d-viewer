import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshoptEncoder } from "meshoptimizer/encoder";
import { orderDrawIndices } from "../../src/renderer/geometry/indexOrder.ts";

test("direct drawing keeps oriented triangles, duplicate faces and original vertex IDs", async () => {
  await MeshoptEncoder.ready;
  const ids = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 128; i++) ids.push(i * 7 + 1, i * 7 + 3, i * 7 + 2);
  }
  const result = orderDrawIndices(Uint32Array.from(ids), 1024, copy => MeshoptEncoder.reorderMesh(copy, true, false));
  assert(result);
  function triangles(indices) {
    const list = [];
    for (let i = 0; i < indices.length; i += 3) list.push(indices.slice(i, i + 3).join(","));
    return list.sort();
  }
  assert.deepEqual(triangles(result), triangles(ids));
  assert.equal(orderDrawIndices(result, 1024, () => assert.fail("already ordered")), null);
  assert.throws(() => orderDrawIndices(new Uint32Array([1, 2, 3]), 3, () => assert.fail()), /Invalid vertex/);
});
