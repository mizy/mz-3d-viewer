import { MeshoptSimplifier as lod } from "meshoptimizer/simplifier";
import spatialUrl from "./spatial.wasm?url&inline";
import { meshletsPerDraw, type MeshletRequest, type MeshletResponse } from "./protocol";

type SpatialKernel = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  prepare(vertices: number, count: number, sequential: boolean): number;
  positions(): number;
  partition(): number;
  ranges(): number;
  indices(): number;
};

/** @entry The instance, scratch and BVH die with this job. Only packed draw buffers cross back. */
async function partition({ positions, normals, weld, indices: source, mode }: MeshletRequest): Promise<MeshletResponse> {
  const count = source?.length ?? positions.length / 3;
  if (!count || count % 3 || positions.length % 3 || count >= 2 ** 24) {
    return { ok: false, message: "Invalid or oversized draw range" };
  }
  if (mode === "lod" && source instanceof Uint32Array) return simplify(source, positions, normals);
  const bytes = await (await fetch(spatialUrl)).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes);
  const kernel = instance.exports as SpatialKernel;
  const start = kernel.prepare(mode === "cull" ? positions.length / 3 : 0, count, !source);
  const indices = new Uint32Array(kernel.memory.buffer, start, count);
  if (source) indices.set(source);
  if (mode === "cull") {
    new Float32Array(kernel.memory.buffer, kernel.positions(), positions.length).set(positions);
    const leaves = kernel.partition();
    if (!leaves) return { ok: false, message: "Invalid geometry" };
    // Partition may grow memory, invalidating all previous typed views.
    const memory = kernel.memory.buffer;
    const boxes = new Float32Array(Math.ceil(leaves / meshletsPerDraw) * meshletsPerDraw * 8);
    boxes.set(new Float32Array(memory, kernel.ranges(), leaves * 8));
    return { ok: true, mode, indices: new Uint32Array(memory, kernel.indices(), count).slice(), boxes };
  }
  return simplify(indices, positions, normals, weld);
}

async function simplify(indices: Uint32Array, positions: Float32Array, normals?: Float32Array, weld = false): Promise<MeshletResponse> {
  const count = indices.length;
  await lod.ready;
  if (!normals || normals.length !== positions.length) return { ok: false, message: "Missing vertex normals" };
  const target = Math.floor(count / 24) * 3;
  const [coarse, relative] = weld
    ? simplifyFacets(positions, normals, target)
    : lod.simplifyWithAttributes(indices, positions, 3, normals, 3, [0.1, 0.1, 0.1], null, target, 0.002, ["Permissive"]);
  const error = relative * lod.getScale(positions, 3);
  if (!coarse.length || coarse.length > count / 2 || !Number.isFinite(error) || error < 0) {
    return { ok: false, message: "No useful motion LOD" };
  }
  const packed = new Uint32Array(count + coarse.length);
  packed.set(coarse);
  packed.set(indices, coarse.length);
  return { ok: true, mode: "lod", indices: packed, coarseCount: coarse.length, error };
}

// Triangle soup has no shared edges. Join coincident corners only when their unit normals
// differ by less than 2.6 degrees. Keep sharp corners separate, and skip unused vertices.
function simplifyFacets(positions: Float32Array, normals: Float32Array, target: number) {
  const ids = lod.generatePositionRemap(positions, 3);
  for (let i = 0; i < ids.length; i++) {
    const a = 3 * i, b = 3 * ids[i];
    const dot = normals[a] * normals[b] + normals[a + 1] * normals[b + 1] + normals[a + 2] * normals[b + 2];
    if (!(dot > 0.999)) ids[i] = i;
  }
  return lod.simplify(ids, positions, 3, target, 0.001, ["Sparse"]);
}

self.onmessage = async ({ data }: MessageEvent<MeshletRequest>) => {
  try {
    const result = await partition(data);
    const transfer: ArrayBuffer[] = result.ok ? [result.indices.buffer] : [];
    if (result.ok && result.mode === "cull") transfer.push(result.boxes.buffer);
    self.postMessage(result, { transfer });
  } catch (error) {
    self.postMessage({ ok: false, message: String(error) } satisfies MeshletResponse);
  }
};
