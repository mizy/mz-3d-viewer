import type { GeometryChunk } from "../contracts/geometrySource";
import type { Bounds } from "../arrays/surface";
import { prepareGeometry } from "./prepareGeometry";

function vectors(values: Float32Array, width: number) {
  if (!(values instanceof Float32Array) || !values.length || values.length % width) throw new RangeError("Invalid page layout");
  return values.length / width;
}

/** @entry Check each bounded packet before scheduling uploads. Bounds include the primitive footprint. */
export function validateChunk(chunk: GeometryChunk, signal: AbortSignal): { bounds: Bounds; bytes: number } {
  signal.throwIfAborted();
  if (chunk.kind === "mesh") {
    const c = chunk.cluster;
    const vertices = vectors(c.position, 3);
    if (!c.color || c.color.length !== 3 || !c.color.every(Number.isFinite) ||
        c.localToModel || c.instanceMatrices || (c.normal && vectors(c.normal, 3) !== vertices) ||
        (c.colors && vectors(c.colors, 3) !== vertices) ||
        (c.index && (!(c.index instanceof Uint16Array || c.index instanceof Uint32Array) || c.index.length % 3)) ||
        (!c.index && vertices % 3)) throw new RangeError("Invalid scene-space mesh");
    if (c.index) {
      for (const id of c.index) if (id >= vertices) throw new RangeError("Index outside vertex table");
    }
    if (prepareGeometry([c], signal)[0][0] !== c) throw new TypeError("Expected a geometry cluster");
    return { bounds: c.bounds, bytes: c.position.byteLength + (c.index?.byteLength ?? 0) +
      (c.colors?.byteLength ?? 0) + (c.normal?.byteLength ?? 0) };
  }
  if (chunk.kind === "points") {
    const n = vectors(chunk.positions, 3);
    if (chunk.colors && vectors(chunk.colors, 3) !== n) throw new RangeError("Invalid point colors");
    return { bounds: chunk.bounds, bytes: chunk.positions.byteLength + (chunk.colors?.byteLength ?? 0) };
  }
  if (chunk.kind !== "gaussian" || vectors(chunk.kernels, 12) > 4096) throw new RangeError("Invalid Gaussian page");
  for (let i = 0; i < chunk.kernels.length; i += 12) {
    const v = chunk.kernels;
    if (!v.subarray(i, i + 12).every(Number.isFinite) || v[i + 3] <= 0 || v[i + 7] <= 0 ||
        v[i + 11] < 0 || Math.abs(Math.hypot(v[i + 4], v[i + 5], v[i + 6]) - 1) > 0.001) {
      throw new RangeError("Invalid Gaussian kernel");
    }
  }
  return { bounds: chunk.bounds, bytes: chunk.kernels.byteLength + 2 * 4096 * 4 };
}
