/* global self */

/** Pack small opaque surfaces into spatially ordered chunks. The part attributes borrow views. */
self.packCadBatches = function packCadBatches(meshes, minimumParts = 64) {
  const maxVertices = 65536;
  const maxParts = 32;
  if (meshes.length < minimumParts) return [];

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const candidates = [];
  for (let i = 0; i < meshes.length; i++) {
    const { position, normal, index, bounds } = meshes[i];
    if (normal?.length !== position.length || !index || position.length / 3 > maxVertices) continue;
    candidates.push(i);
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], bounds[axis]);
      max[axis] = Math.max(max[axis], bounds[axis + 3]);
    }
  }
  if (candidates.length < Math.min(32, minimumParts)) return [];

  const spans = max.map((value, axis) => value - min[axis]);
  const axis = spans.indexOf(Math.max(...spans));
  const center = (i) => meshes[i].bounds[axis] + meshes[i].bounds[axis + 3];
  candidates.sort((a, b) => center(a) - center(b));
  const batches = [];
  let members = [];
  let vertices = 0;
  let indices = 0;
  for (const i of candidates) {
    const mesh = meshes[i];
    const size = mesh.position.length / 3;
    if (members.length >= maxParts || vertices + size > maxVertices) flush();
    members.push(i);
    vertices += size;
    indices += mesh.index.length;
  }
  flush();
  return batches;

  function flush() {
    if (members.length > 1) batches.push(packBatch(meshes, members, vertices, indices));
    members = [];
    vertices = 0;
    indices = 0;
  }
};

function packBatch(meshes, members, vertices, indices) {
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(position.length);
  const index = new Uint16Array(indices);
  const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let vertexOffset = 0;
  let indexOffset = 0;
  for (const member of members) {
    const mesh = meshes[member];
    const start = vertexOffset * 3;
    const end = start + mesh.position.length;
    position.set(mesh.position, start);
    normal.set(mesh.normal, start);
    mesh.position = position.subarray(start, end);
    mesh.normal = normal.subarray(start, end);
    for (const vertex of mesh.index) index[indexOffset++] = vertexOffset + vertex;
    for (let axis = 0; axis < 3; axis++) {
      bounds[axis] = Math.min(bounds[axis], mesh.bounds[axis]);
      bounds[axis + 3] = Math.max(bounds[axis + 3], mesh.bounds[axis + 3]);
    }
    vertexOffset = end / 3;
  }
  return { position, normal, index, bounds, members };
}
