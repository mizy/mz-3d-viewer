import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInThisContext } from "node:vm";

const path = new URL("../../public/wasm/prism/face-clusters.js", import.meta.url);
const { createFaceStream, decodeCluster } = runInThisContext(
  `(() => { ${readFileSync(path, "utf8")}\nreturn { createFaceStream, decodeCluster } })()`
);
const body = 2n ** 60n + 1n;
function packet(clusterId) {
  return {
    cluster: { version: 1, total: 2, clusterId, instanceId: 0 },
    positions: new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,0, 1,1,0]),
    normals: new Float32Array([0,0,1, 0,0,1, 0,0,1]),
    indices: new Uint32Array([0,1,2]), colors: new Uint8Array(12),
    spans: BigUint64Array.of(body, body + BigInt(clusterId + 1), 0n, 3n),
    names: new Map([[body, ["Body", []]]])
  };
}
function consume(stream) {
  const r = stream.take();
  return stream.append(decodeCluster(r, [0], x => x), r.spans);
}

test("reordered Prism lanes publish a stable prefix and retain u64 face identities", () => {
  const stream = createFaceStream();
  stream.enqueue(packet(1));
  assert.equal(stream.take(), undefined);
  assert.throws(() => stream.enqueue(packet(1)), /sequence/);
  stream.enqueue(packet(0));
  const first = consume(stream);
  assert.equal(first.replace, false);
  structuredClone(first, { transfer: [first.meshes[0].position.buffer] });
  const last = consume(stream);
  assert.equal(last.replace, true);
  const [part] = last.meshes;
  assert.equal(part.prism.bodyId, String(body));
  assert.deepEqual([...part.faceIds], [body+1n,body+2n]);
  assert.deepEqual([...part.index], [0,1,2,3,4,5]);
  assert.deepEqual([...part.faceRanges], [0,0,1,1]);
  stream.finish();
});

test("missing clusters, repeated faces, invalid layouts and interval gaps fail closed", () => {
  for (const corrupt of [
    p => { p.spans[1] = body+1n; },
    p => { p.spans[2] = 1n; },
    p => { p.normals = new Float32Array(0); },
    p => { p.positions[9] = Infinity; }
  ]) {
    const stream = createFaceStream();
    stream.enqueue(packet(0));
    consume(stream);
    assert.throws(() => stream.finish(), /Incomplete/);
    const second = packet(1);
    corrupt(second);
    stream.enqueue(second);
    assert.throws(() => consume(stream), /Inconsistent|Invalid/);
  }
});
