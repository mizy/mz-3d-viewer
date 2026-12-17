import * as THREE from "three/webgpu";
import { LineSegments2 } from "three/addons/lines/webgpu/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { disposeObject } from "../frames/dispose";
import { cadFaceSpans, noteClosedCadSurface } from "./cadFaces";
import { cadLayerDepth, CadDepthMaterials } from "./cadLayerDepth";
import type { EdgeGroups, EdgeRequest, EdgeResponse, EdgeSegments } from "./protocol";

/** Dark enough to read on the grey default material, light enough not to vanish on dark presets. */
const EDGE_COLOR = 0x2b3644;

export type EdgeOptions = Readonly<{
  /**
   * Line width in CSS pixels. `Line2NodeMaterial` divides the offset by
   * `viewport.w / renderer.getPixelRatio()`, so it already accounts for the device pixel ratio —
   * multiply by the DPR here and a retina display draws twice as thick.
   */
  width: number;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}>;

function copyGeometry(geometry: THREE.BufferGeometry): EdgeRequest {
  const attribute = geometry.getAttribute("position");
  const positions = new Float32Array(attribute.count * 3);
  if (attribute instanceof THREE.BufferAttribute && attribute.itemSize === 3 && !attribute.normalized) {
    positions.set(attribute.array);
  } else {
    for (let i = 0; i < attribute.count; i++) {
      positions[i * 3] = attribute.getX(i);
      positions[i * 3 + 1] = attribute.getY(i);
      positions[i * 3 + 2] = attribute.getZ(i);
    }
  }
  const index = geometry.index?.array;
  const indices = index === undefined ? null : index instanceof Uint16Array ? new Uint16Array(index) : new Uint32Array(index);
  return { positions, indices, faces: cadFaceSpans(geometry) ?? [] };
}

function requestEdges(worker: Worker, input: EdgeRequest, signal: AbortSignal): Promise<EdgeSegments> {
  return new Promise((resolve, reject) => {
    const abort = (): void => { worker.terminate(); reject(signal.reason); };
    const finish = (): void => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = (event) => { finish(); reject(new Error(event.message)); };
    worker.onmessageerror = () => { finish(); reject(new Error("无法读取边线计算结果")); };
    worker.onmessage = ({ data }: MessageEvent<EdgeResponse>) => {
      finish();
      if (data.ok) resolve(data);
      else reject(new Error(data.message));
    };
    try {
      const transfer = [input.positions.buffer];
      if (input.indices !== null) transfer.push(input.indices.buffer);
      worker.postMessage(input, transfer);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

// Cover rounding differences between line and surface vertex paths on float depth.
// Keep well below the 64-unit spacing between overlapping CAD layers.
export const EDGE_DEPTH_UNITS = -8;

/**
 * Fat lines instead of `LineBasicMaterial`.
 *
 * `LineBasicMaterial` is stuck at one device pixel — the GPU ignores `linewidth` — and its
 * fragments land exactly on the facet plane, which is where the z-fighting came from. The
 * screen-space quads of `Line2NodeMaterial` give a real width with analytic anti-aliasing, and
 * because they are triangles the pipeline can carry a negative polygon offset, pulling the line
 * towards the camera so it wins the depth test against the surface it belongs to.
 */
export function createEdgeMaterial(width: number, color = EDGE_COLOR): THREE.Line2NodeMaterial {
  const material = new THREE.Line2NodeMaterial({
    color,
    linewidth: width,
    worldUnits: false,
    alphaToCoverage: true
  });
  material.polygonOffset = true;
  // A slope-scaled bias can pull recessed edges through a thin cover at oblique angles.
  material.polygonOffsetUnits = EDGE_DEPTH_UNITS;
  return material;
}

const edgeGroups = new WeakMap<LineSegmentsGeometry, EdgeGroups>();
const sourceMeshes = new WeakMap<LineSegments2, THREE.Mesh>();

export function edgeSourceMesh(line: LineSegments2): THREE.Mesh | undefined {
  return sourceMeshes.get(line);
}

export type EdgeHit = Readonly<{ line: LineSegments2; start: number; count: number }>;

export function edgeAt(line: LineSegments2, segment: number): EdgeHit | null {
  if (segment < 0 || segment >= line.geometry.instanceCount) return null;
  const groups = edgeGroups.get(line.geometry);
  if (groups === undefined) return { line, start: segment, count: 1 };
  const group = groups.groupBySegment[segment];
  return { line, start: groups.starts[group], count: groups.starts[group + 1] - groups.starts[group] };
}

export function sameEdge(first: EdgeHit | null, second: EdgeHit | null): boolean {
  return first?.line === second?.line && first?.start === second?.start;
}

export type PackedCadEdges = { positions: Float32Array; members: LineSegments2[] };

/** @entry Compute each shared geometry once and keep a live transform per mesh instance. */
export async function createEdges(root: THREE.Object3D, options: EdgeOptions): Promise<{ group: THREE.Group; packed: PackedCadEdges | null }> {
  const { width, signal } = options;
  signal.throwIfAborted();
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => { if (node instanceof THREE.Mesh && cadFaceSpans(node.geometry)?.length) meshes.push(node); });
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  if (meshes.length === 0) return { group, packed: null };
  const material = createEdgeMaterial(width);
  const depthMaterials = new CadDepthMaterials();
  const buffers = new Map<THREE.BufferGeometry, LineSegmentsGeometry | null>();
  try {
    const results = await computeEdges(meshes, options);
    // STEP assembly parts use root-local coordinates. Both the display batch and the exact
    // per-part pick proxies can borrow views into one immutable segment buffer.
    let packed: PackedCadEdges | null = null;
    const regular = meshes.filter(mesh => !cadLayerDepth(mesh));
    if (regular.length >= 64 && meshes.length === results.size && regular.every(mesh => mesh.parent === root)) {
      const geometries = regular.map(mesh => mesh.geometry);
      let length = 0;
      for (const geometry of geometries) length += results.get(geometry)!.positions.length;
      if (length) {
        const positions = new Float32Array(length);
        packed = { positions, members: [] };
        let offset = 0;
        for (const geometry of geometries) {
          const result = results.get(geometry)!;
          const end = offset + result.positions.length;
          positions.set(result.positions, offset);
          results.set(geometry, { ...result, positions: positions.subarray(offset, end) });
          offset = end;
        }
      }
    }
    for (const mesh of meshes) {
      signal.throwIfAborted();
      let buffer = buffers.get(mesh.geometry);
      if (buffer === undefined) {
        const { positions, groups, closedOutward } = results.get(mesh.geometry)!;
        if (closedOutward) noteClosedCadSurface(mesh.geometry);
        if (positions.length === 0) {
          buffer = null;
        } else {
          buffer = new LineSegmentsGeometry();
          buffer.setPositions(positions);
          if (groups !== null) edgeGroups.set(buffer, groups);
        }
        buffers.set(mesh.geometry, buffer);
      }
      if (buffer !== null) {
        const units = cadLayerDepth(mesh);
        const lines = new LineSegments2(buffer, depthMaterials.get(material, units));
        if (!units) packed?.members.push(lines);
        lines.renderOrder = 1;
        sourceMeshes.set(lines, mesh);
        // The line shares the mesh's matrix instances, so exploded parts carry their edges along
        // without anything being rebuilt or re-uploaded.
        lines.matrixAutoUpdate = false;
        lines.matrixWorldAutoUpdate = false;
        lines.matrix = mesh.matrixWorld;
        lines.matrixWorld = mesh.matrixWorld;
        group.add(lines);
      }
    }
    return { group, packed };
  } catch (error) {
    disposeObject(group);
    throw error;
  } finally {
    if (!group.children.some(line => line instanceof LineSegments2 && line.material === material)) material.dispose();
  }
}

async function computeEdges(meshes: readonly THREE.Mesh[], { signal, onProgress }: EdgeOptions):
  Promise<Map<THREE.BufferGeometry, EdgeSegments>> {
  const counts = new Map<THREE.BufferGeometry, number>();
  for (const { geometry } of meshes) counts.set(geometry, (counts.get(geometry) ?? 0) + 1);
  const sharedQueue = counts.entries();
  const poolSize = Math.min(3, Math.ceil(counts.size / 32), Math.max(1, Math.floor(navigator.hardwareConcurrency / 3)));
  const workers: Worker[] = [];
  const results = new Map<THREE.BufferGeometry, EdgeSegments>();
  const controller = new AbortController();
  const workSignal = controller.signal;
  const cancel = (): void => controller.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  let done = 0;
  try {
    for (let i = 0; i < poolSize; i++) workers.push(new Worker(new URL("./edges.worker.ts", import.meta.url), { type: "module" }));
    await Promise.all(workers.map(async (worker) => {
      for (const [geometry, instances] of sharedQueue) {
        workSignal.throwIfAborted();
        results.set(geometry, await requestEdges(worker, copyGeometry(geometry), workSignal));
        done += instances;
        onProgress?.(done, meshes.length);
      }
    }));
    return results;
  } finally {
    signal.removeEventListener("abort", cancel);
    controller.abort();
    for (const worker of workers) worker.terminate();
  }
}
