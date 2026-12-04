import type { CheckMesh, MeshHealth } from "./geometryCheckProtocol";

type Incidence = { face: number; count: number; forward: number };

/** @entry Inspect connectivity on the current tessellation, without healing the source. */
export function meshHealth({ part, positions, indices, faces }: CheckMesh): MeshHealth {
  const count = positions.length / 3;
  if (count >= 2 ** 26) throw Error("单个部件的顶点数超出体检范围");
  const stride = count + 1;
  const vertexIds = new Uint32Array(count);
  const welded = new Map<string, number>();
  const edges = new Map<number, Incidence>();
  const parents = faces.map((_, i) => i);
  let degenerate = 0;

  function root(i: number): number {
    while (parents[i] !== i) { parents[i] = parents[parents[i]]; i = parents[i]; }
    return i;
  }
  function vertexId(i: number): number {
    if (vertexIds[i]) return vertexIds[i];
    const k = i * 3;
    const key = `${positions[k]},${positions[k + 1]},${positions[k + 2]}`;
    let id = welded.get(key);
    if (id === undefined) welded.set(key, id = welded.size + 1);
    return vertexIds[i] = id;
  }
  function edge(a: number, b: number, face: number): void {
    const key = Math.min(a, b) * stride + Math.max(a, b);
    const forward = Number(a < b);
    const linked = edges.get(key);
    if (!linked) { edges.set(key, { face, count: 1, forward }); return; }
    linked.count++;
    linked.forward += forward;
    if (linked.face >= 0 && face >= 0 && faces[linked.face].color === faces[face].color) {
      const first = root(linked.face), second = root(face);
      if (first !== second) parents[second] = first;
    }
  }

  let candidate = 0;
  for (let i = 0, length = indices?.length ?? count; i + 2 < length; i += 3) {
    while (candidate < faces.length && i >= faces[candidate].start + faces[candidate].count) candidate++;
    const face = candidate < faces.length && i >= faces[candidate].start ? candidate : -1;
    const a = indices?.[i] ?? i, b = indices?.[i + 1] ?? i + 1, c = indices?.[i + 2] ?? i + 2;
    const ia = vertexId(a), ib = vertexId(b), ic = vertexId(c);
    if (ia === ib || ib === ic || ic === ia || zeroArea(positions, a * 3, b * 3, c * 3)) { degenerate++; continue; }
    edge(ia, ib, face); edge(ib, ic, face); edge(ic, ia, face);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < parents.length; i++) {
    const key = root(i);
    let faces = groups.get(key);
    if (!faces) groups.set(key, faces = []);
    faces.push(i);
  }
  let open = 0, nonManifold = 0, winding = 0;
  for (const { count, forward } of edges.values()) {
    if (count === 1) open++;
    else if (count > 2) nonManifold++;
    else if (forward !== 1) winding++;
  }
  return { part, open, nonManifold, winding, degenerate, groups: [...groups.values()] };
}

function zeroArea(p: Float32Array, a: number, b: number, c: number): boolean {
  const ax = p[b] - p[a], ay = p[b + 1] - p[a + 1], az = p[b + 2] - p[a + 2];
  const bx = p[c] - p[a], by = p[c + 1] - p[a + 1], bz = p[c + 2] - p[a + 2];
  return ax * by === ay * bx && ay * bz === az * by && az * bx === ax * bz;
}
