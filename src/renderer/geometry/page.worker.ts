import { compactPage } from "./indexedPage";
import spatialUrl from "./spatial.wasm?url&inline";
import { meshletsPerDraw, pageSlots } from "./protocol";
import { MeshoptSimplifier as lod } from "meshoptimizer/simplifier";
import type { PageRequest, PageResponse } from "./protocol";

type PageKernel = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  prepare(vertices: number, count: number, sequential: boolean): number;
  positions(): number;
  partition_page(slots: number): number;
  ranges(): number;
  indices(): number;
};
const kernel = fetch(spatialUrl).then(r => r.arrayBuffer()).then(bytes => WebAssembly.instantiate(bytes))
  .then(({ instance }) => instance.exports as PageKernel);

function sortPage(k: PageKernel, positions: Float32Array, ids: Uint32Array) {
  const address = k.prepare(positions.length / 3, ids.length, false);
  new Uint32Array(k.memory.buffer, address, ids.length).set(ids);
  new Float32Array(k.memory.buffer, k.positions(), positions.length).set(positions);
  const n = k.partition_page(meshletsPerDraw);
  if (!n) throw new Error("Spatial partition failed");
  const boxes = new Float32Array(meshletsPerDraw * 8);
  boxes.set(new Float32Array(k.memory.buffer, k.ranges(), n * 8));
  return { indices: new Uint32Array(k.memory.buffer, k.indices(), ids.length).slice(), boxes };
}

let table: { positions: Float32Array; normals?: Float32Array } | undefined;

function unpack(request: PageRequest) {
  if (request.mode === "indexed") {
    table = request.vertices ?? table;
    if (!table) throw new Error("Missing page vertices");
    return compactPage(table, request.index);
  }
  table = undefined;
  const { positions, normals } = request;
  const full = Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
  return { positions, normals, full, source: undefined };
}

async function build(request: PageRequest): Promise<Extract<PageResponse, { ok: true }>> {
  const { target } = request;
  const { positions, normals, full, source: vertexIds } = unpack(request);
  const count = full.length;
  if (!count || count % 3 || !Number.isInteger(target) || target < 1 ||
      (normals && normals.length !== positions.length)) throw new Error("Invalid page");
  await lod.ready;
  const reduce = (goal: number, limit: number) => normals
    ? lod.simplifyWithAttributes(full, positions, 3, normals, 3, [0.1, 0.1, 0.1], null, goal, limit, ["Permissive"])
    : lod.simplifySloppy(full, positions, 3, null, goal, limit);
  const [ids, relative] = reduce(target * 3, normals ? 0.004 : 0.02);
  const [middle, relativeMid] = reduce(Math.min(target * 15, Math.floor(count / 6) * 3), 0.004);
  const scale = lod.getScale(positions, 3);
  if (!ids.length || !middle.length || !Number.isFinite((relative + relativeMid) * scale)) throw new Error("No useful page LOD");
  const k = await kernel;
  const indices = new Uint32Array(ids.length + middle.length + full.length);
  const boxes = new Float32Array(pageSlots * 8);
  let offset = 0;
  for (const [level, source] of [ids, middle, full].entries()) {
    const sorted = sortPage(k, positions, source);
    indices.set(sorted.indices, offset);
    for (let i = 0; i < sorted.boxes.length && sorted.boxes[i + 7]; i += 8) {
      sorted.boxes[i + 3] += offset;
      sorted.boxes[i + 7] += offset;
    }
    boxes.set(sorted.boxes, level * meshletsPerDraw * 8);
    offset += source.length;
  }
  if (vertexIds) for (let i = 0; i < indices.length; i++) indices[i] = vertexIds[indices[i]];
  boxes[boxes.length - 4] = relative * scale;
  boxes[boxes.length - 3] = relativeMid * scale;
  return { ok: true, indices, boxes, coarse: ids.length, medium: middle.length };
}

self.onmessage = async ({ data }: MessageEvent<PageRequest>) => {
  try {
    const response = await build(data);
    self.postMessage(response, { transfer: [response.indices.buffer, response.boxes.buffer] });
  } catch (error) {
    self.postMessage({ ok: false, message: String(error) } satisfies PageResponse);
  }
};
