// A single placement may span many decoder lanes. An unacknowledged lane owns at most one packet.
// Coalesce complete prefixes geometrically so the compatibility viewer uploads O(total) vertices.
function createFaceStream() {
  const pending = new Map(), parts = [], seen = new Set();
  let body, total, next = 0, previousSize = 0, size = 0;

  function enqueue(packet) {
    const { version, clusterId, total: count, instanceId } = packet.cluster;
    total ??= count;
    if (version !== 1 || instanceId !== 0 || !Number.isSafeInteger(count) || count < 1 || count !== total ||
        !Number.isSafeInteger(clusterId) || clusterId < next || clusterId >= total || pending.has(clusterId)) {
      throw Error("Invalid Prism cluster sequence");
    }
    pending.set(clusterId, packet);
  }
  function take() {
    const packet = pending.get(next);
    if (!packet) return;
    pending.delete(next++);
    return packet;
  }
  function append(part, spans) {
    if (!(spans instanceof BigUint64Array) || !spans.length || spans.length !== part.faceRanges.length * 2) {
      throw Error("Invalid Prism face table");
    }
    body ??= spans[0];
    const faces = new BigUint64Array(spans.length / 4);
    let cursor = 0;
    for (let i = 0; i < spans.length; i += 4) {
      if (spans[i] !== body || seen.has(spans[i + 1])) throw Error("Inconsistent Prism face identity");
      const end = Number(spans[i + 3]);
      if (Number(spans[i + 2]) !== cursor || end <= cursor || end > part.index.length || end % 3) {
        throw Error("Invalid Prism face interval");
      }
      part.faceRanges[i / 2] = cursor / 3;
      part.faceRanges[i / 2 + 1] = end / 3 - 1;
      cursor = end;
      faces[i / 4] = spans[i + 1];
      seen.add(spans[i + 1]);
    }
    if (cursor !== part.index.length) throw Error("Incomplete Prism face coverage");
    parts.push({ ...part, faces });
    size += part.index.length;
    if (next !== total && size < 2 * previousSize) return;
    const message = { type: "chunk", replace: previousSize > 0, meshes: [snapshot()], batches: [] };
    previousSize = size;
    if (next === total) { parts.length = 0; seen.clear(); }
    return message;
  }
  function snapshot() {
    const length = parts.reduce((n, part) => n + part.position.length, 0);
    const position = new Float32Array(length), normal = new Float32Array(length), colors = new Float32Array(length);
    const index = new Uint32Array(size), faceRanges = new Uint32Array(seen.size * 2);
    const faceIds = new BigUint64Array(seen.size), bounds = [...parts[0].bounds];
    let vertex = 0, element = 0, face = 0;
    for (const part of parts) {
      position.set(part.position, vertex);
      normal.set(part.normal, vertex);
      if (part.colors) colors.set(part.colors, vertex);
      else for (let i = 0; i < part.position.length; i++) colors[vertex + i] = part.color[i % 3];
      for (let i = 0; i < part.index.length; i++) index[element + i] = part.index[i] + vertex / 3;
      for (let i = 0; i < part.faceRanges.length; i++) faceRanges[2 * face + i] = part.faceRanges[i] + element / 3;
      faceIds.set(part.faces, face);
      for (let axis = 0; axis < 3; axis++) {
        bounds[axis] = Math.min(bounds[axis], part.bounds[axis]);
        bounds[axis + 3] = Math.max(bounds[axis + 3], part.bounds[axis + 3]);
      }
      vertex += part.position.length;
      element += part.index.length;
      face += part.faces.length;
    }
    const { name, assemblyPath, color } = parts[0];
    return { name, assemblyPath, color, position, normal, colors, bounds, index, faceRanges,
      prism: { version: 1, bodyId: body.toString(), instanceId: 0, clusterCount: next, total }, faceIds };
  }
  return { enqueue, take, append, finish() {
    if (total !== undefined && next !== total) throw Error("Incomplete Prism cluster stream");
  }};
}

// Single-body fast path. Rust validated local indices and fused unit conversion with bounds.
// No vertex min/max scan, index rebasing or repeated occurrence lookup in this adapter.
function decodeCluster(r, linear, branch) {
  const { positions, normals, indices, spans, colors } = r;
  if (!(positions instanceof Float32Array) || !(normals instanceof Float32Array) ||
      !(indices instanceof Uint32Array) || !(colors instanceof Uint8Array) ||
      !(spans instanceof BigUint64Array) || !spans.length || spans.length % 4 ||
      !indices.length || indices.length % 3 || positions.length !== normals.length + 6 ||
      normals.length % 3 || colors.length * 3 !== normals.length * 4) throw Error("Invalid GeometryCluster v1");
  const bounds = Array.from(positions.subarray(-6));
  if (!bounds.every(Number.isFinite) || bounds.some((v,i) => i < 3 && v > bounds[i+3])) throw Error("Invalid bounds");
  const [label, paths] = r.names.get(spans[0]);
  const assemblyPath = paths[0]?.map(branch);
  const rgb = new Float32Array(normals.length);
  for (let i = 0, j = 0; i < colors.length; i += 4) {
    rgb[j++] = linear[colors[i]];
    rgb[j++] = linear[colors[i+1]];
    rgb[j++] = linear[colors[i+2]];
  }
  return { name: label || assemblyPath?.at(-1)?.name || "Body #" + spans[0], assemblyPath,
    position: positions.subarray(0, -6), normal: normals, index: indices, bounds,
    color: [rgb[0], rgb[1], rgb[2]], colors: rgb, faceRanges: new Uint32Array(spans.length / 2) };
}
