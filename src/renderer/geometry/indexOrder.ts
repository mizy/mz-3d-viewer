/** Estimate reuse in short index runs without building a cache per triangle. */
function references(indices: Uint32Array, vertices: number): number {
  const seen = new Uint32Array(vertices);
  let count = 0;
  for (let start = 0; start < indices.length; start += 96) {
    const end = Math.min(indices.length, start + 96);
    for (let i = start; i < end; i++) {
      const vertex = indices[i];
      if (vertex >= vertices) throw new Error("Invalid vertex reference");
      if (seen[vertex] === end) continue;
      seen[vertex] = end;
      count++;
    }
  }
  return count;
}

/** The encoder permutes vertex IDs too. Undo that part to keep all source attributes shared. */
export function orderDrawIndices(indices: Uint32Array, vertices: number,
  reorder: (indices: Uint32Array) => [Uint32Array, number]) {
  const original = references(indices, vertices);
  if (original < indices.length / 2) return null;
  const [mapping, used] = reorder(indices);
  const inverse = new Uint32Array(used);
  for (let i = 0; i < mapping.length; i++) if (mapping[i] < used) inverse[mapping[i]] = i;
  for (let i = 0; i < indices.length; i++) indices[i] = inverse[indices[i]];
  return references(indices, vertices) < original * 0.9 ? indices : null;
}
