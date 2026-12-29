import { MeshoptEncoder } from "meshoptimizer/encoder";
import { orderDrawIndices } from "./indexOrder";
import type { IndexOrderRequest, MeshletResponse } from "./protocol";

self.onmessage = async ({ data }: MessageEvent<IndexOrderRequest>) => {
  try {
    await MeshoptEncoder.ready;
    const indices = orderDrawIndices(data.indices, data.vertices, ids => MeshoptEncoder.reorderMesh(ids, true, false));
    if (!indices || !(indices.buffer instanceof ArrayBuffer)) throw new Error("Existing index order retained");
    self.postMessage({ ok: true, mode: "direct", indices: new Uint32Array(indices.buffer, indices.byteOffset, indices.length) } satisfies MeshletResponse, { transfer: [indices.buffer] });
  } catch (error) {
    self.postMessage({ ok: false, message: String(error) } satisfies MeshletResponse);
  }
};
