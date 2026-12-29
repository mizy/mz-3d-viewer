type Table = { positions: Float32Array; normals?: Float32Array };

/** @entry Build a compact worker-local vertex table. Map packed LOD indices back to source IDs after sorting. */
export function compactPage(table: Table, index: Uint16Array | Uint32Array) {
  const count = table.positions.length / 3;
  if (!index.length || index.length % 3 || !Number.isInteger(count) ||
      (table.normals && table.normals.length !== table.positions.length)) throw new RangeError("Invalid indexed page");
  const lookup = new Map<number, number>();
  const source = new Uint32Array(Math.min(index.length, count));
  const full = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) {
    const id = index[i];
    if (id >= count) throw new RangeError("Index outside vertex table");
    let local = lookup.get(id);
    if (local === undefined) {
      local = lookup.size;
      lookup.set(id, local);
      source[local] = id;
    }
    full[i] = local;
  }
  const gather = (values: Float32Array) => {
    const result = new Float32Array(lookup.size * 3);
    for (let i = 0; i < lookup.size; i++) {
      const start = source[i] * 3;
      result[i * 3] = values[start];
      result[i * 3 + 1] = values[start + 1];
      result[i * 3 + 2] = values[start + 2];
    }
    return result;
  };
  return { full, source, positions: gather(table.positions), normals: table.normals && gather(table.normals) };
}
