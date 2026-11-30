import type { SurfacePart, CadBatchBuffers } from "../arrays/surface";

export type CadBuffers = Readonly<{ meshes: SurfacePart[]; batches: CadBatchBuffers[]; logs: string[] }>;

// Only the app opts into sharing these immutable buffers. Parsed scene objects are rebuilt
// on every hit. This single entry remains in tab memory and never persists to disk.
const SESSION_CACHE_LIMIT = 96 * 1024 * 1024;
let recentStep: { key: string; buffers: CadBuffers } | null = null;

export function cachedStep(key: string): CadBuffers | undefined {
  return recentStep?.key === key ? recentStep.buffers : undefined;
}

export function cacheStep(key: string, buffers: CadBuffers): void {
  const arrays = new Set<ArrayBufferLike>();
  for (const { position, normal, index, faceRanges } of buffers.meshes) {
    arrays.add(position.buffer);
    arrays.add(faceRanges.buffer);
    if (normal !== null) arrays.add(normal.buffer);
    if (index !== null) arrays.add(index.buffer);
  }
  for (const { index } of buffers.batches) arrays.add(index.buffer);
  let bytes = 0;
  for (const array of arrays) bytes += array.byteLength;
  recentStep = bytes <= SESSION_CACHE_LIMIT ? { key, buffers } : null;
}
