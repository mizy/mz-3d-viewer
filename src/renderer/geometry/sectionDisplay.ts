import * as THREE from "three/webgpu";
import { LineSegments2 } from "three/addons/lines/webgpu/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { createEdgeMaterial } from "./buildEdges";
import { isClosedCadSurface } from "./cadFaces";
import { isVisible, partBounds, type ViewQuery } from "./partQueries";
import { partsInRegion } from "./regionPick";
import type { RegionSelection } from "../../data/arrays/screenRegion";
import type { SurfaceHit } from "./surfaceHit";
import type { SectionMode } from "../../data/catalog/inspectionView";
import type { CutPlane, SectionMesh, SectionRequest, SectionResponse } from "./sectionProtocol";

type SectionModel = Readonly<{
  id: string;
  root: THREE.Object3D;
  parts: readonly { mesh: THREE.Mesh }[];
  appearance: { ghosted: ReadonlySet<THREE.Mesh> };
}>;

type Input = Readonly<{
  revision: number;
  mode: SectionMode;
  width: number;
  planes: readonly THREE.Plane[];
  models: readonly SectionModel[];
}>;

type Owner = Pick<SurfaceHit, "modelId" | "partIndex" | "mesh">;
type SectionPick = { hit: SurfaceHit; depth: number; distance: number };
type Prepared = Exclude<SectionRequest, { cancel: number }> & { owners: Map<number, Owner>; transfers: ArrayBuffer[] };

const PLANE_SETTLE_MS = 32;
const MESH_CACHE_BYTES = 96 * 1024 * 1024;

/** @entry Own section worker data and the two derived scene draws. Source meshes remain available to ordinary picking. */
export class SectionDisplay {
  readonly root = new THREE.Group();
  private readonly cap = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x638d88 }));
  private readonly curve = new LineSegments2(new LineSegmentsGeometry(), createEdgeMaterial(1.5, 0x9ce4d9));
  private readonly registration = new WeakMap<THREE.Mesh, number>();
  private readonly registered = new Map<number, number>();
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private owners = new Map<number, Owner>();
  private ids = new Uint32Array();
  private ends = new Uint32Array();
  private worker: Worker | null = null;
  private timer: number | null = null;
  private input: Input | null = null;
  private serial = 0;
  private shownRevision = -1;
  private queriedAt = 0;
  private nextMeshId = 1;
  status: "idle" | "pending" | "ready" | "failed" = "idle";
  elapsedMs = 0;
  prepMs = 0;
  residentBytes = 0;

  constructor(private readonly invalidate: () => void) {
    this.root.name = "Section display";
    this.root.visible = false;
    this.curve.renderOrder = 2;
    this.root.add(this.cap, this.curve);
  }

  sync(input: Input): void {
    this.curve.material.linewidth = Math.max(input.width, 1.5);
    if (this.input?.revision === input.revision && this.input.mode === input.mode) return;
    const id = ++this.serial;
    this.input = input;
    this.root.visible = false;
    this.cancelTimer();
    if (input.mode === "clip" || !input.planes.length || input.models.length === 0) {
      if (this.worker || this.status !== "idle") this.release();
      this.status = "idle";
      return;
    }
    this.worker?.postMessage({ cancel: id } satisfies SectionRequest);
    this.status = "pending";
    this.timer = window.setTimeout(() => {
      this.timer = null;
      try { this.request(id, input); }
      catch { this.fail(); }
    }, PLANE_SETTLE_MS);
  }

  reset(): void {
    this.serial++;
    this.input = null;
    this.cancelTimer();
    this.release();
  }

  dispose(): void {
    this.reset();
    this.curve.geometry.dispose();
    this.cap.geometry.dispose();
    this.curve.material.dispose();
    this.cap.material.dispose();
  }

  pick(x: number, y: number, camera: THREE.Camera, viewport: DOMRectReadOnly, revision: number): SectionPick | null {
    if (!this.root.visible || !this.cap.visible || this.shownRevision !== revision || !viewport.width || !viewport.height) return null;
    this.ndc.set((x - viewport.left) / viewport.width * 2 - 1, 1 - (y - viewport.top) / viewport.height * 2);
    if (Math.abs(this.ndc.x) > 1 || Math.abs(this.ndc.y) > 1) return null;
    camera.updateWorldMatrix(true, false);
    this.ray.setFromCamera(this.ndc, camera);
    for (const hit of this.ray.intersectObject(this.cap, false)) {
      if (hit.faceIndex == null) continue;
      const planes = this.input?.planes ?? [];
      const plane = planes.reduce<THREE.Plane | undefined>((nearest, next) =>
        !nearest || Math.abs(next.distanceToPoint(hit.point)) < Math.abs(nearest.distanceToPoint(hit.point)) ? next : nearest, undefined);
      // Recover the analytic clipping plane after the Float32 upload, so measurement anchors stay on the cut.
      plane?.projectPoint(hit.point, hit.point);
      for (const other of planes) {
        const offset = other.distanceToPoint(hit.point);
        if (offset < 0) hit.point.addScaledVector(other.normal, -offset);
      }
      const depth = -hit.point.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const view = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
      if (depth < view.near || depth > view.far) continue;
      const owner = this.owners.get(this.ids[rangeIndex(this.ends, hit.faceIndex)]);
      if (!owner) continue;
      return { hit: { ...owner, localPoint: owner.mesh.worldToLocal(hit.point), face: null, edge: null, triangleIndex: null },
        depth, distance: hit.distance };
    }
    return null;
  }

  crossingParts(modelId: string, view: ViewQuery, region: RegionSelection, revision: number): number[] {
    if (!this.root.visible || !this.cap.visible || this.shownRevision !== revision) return [];
    const ranges: { mesh: THREE.Mesh; range: { start: number; count: number }; partIndex: number }[] = [];
    for (const [i, end] of this.ends.entries()) {
      const owner = this.owners.get(this.ids[i]);
      if (owner?.modelId !== modelId) continue;
      const start = i ? this.ends[i - 1] : 0;
      ranges.push({ mesh: this.cap, range: { start: start * 3, count: (end - start) * 3 }, partIndex: owner.partIndex });
    }
    // Generated cap triangles have already been clipped against the other cut planes.
    return partsInRegion(ranges, { ...view, planes: [] }, region).map(i => ranges[i].partIndex);
  }

  private cancelTimer(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }

  private release(): void {
    this.worker?.terminate();
    this.worker = null;
    this.registered.clear();
    this.replaceGeometry(new THREE.BufferGeometry(), new LineSegmentsGeometry());
    this.ids = new Uint32Array();
    this.ends = new Uint32Array();
    this.owners.clear();
    this.shownRevision = -1;
    this.status = "idle";
    this.root.visible = false;
    this.elapsedMs = 0;
    this.prepMs = 0;
    this.residentBytes = 0;
  }

  private fail(): void {
    this.release();
    this.status = "failed";
    this.invalidate();
  }

  private request(id: number, input: Input): void {
    if (id !== this.serial) return;
    if (!this.worker) {
      const worker = new Worker(new URL("./section.worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<SectionResponse>) => this.receive(event.data);
      worker.onerror = () => { if (this.worker === worker) this.fail(); };
    }
    const began = performance.now();
    const { transfers, owners, ...data } = collectParts(id, input, mesh => this.assetId(mesh), this.registered);
    for (const mesh of data.meshes) {
      const bytes = mesh.positions.byteLength + (mesh.indices?.byteLength ?? 0);
      this.registered.set(mesh.id, bytes);
      this.residentBytes += bytes;
    }
    for (const [asset, bytes] of this.registered) {
      if (this.residentBytes <= MESH_CACHE_BYTES) break;
      if (owners.has(asset)) continue;
      data.discard.push(asset);
      this.registered.delete(asset);
      this.residentBytes -= bytes;
    }
    this.queriedAt = performance.now();
    this.worker.postMessage(data satisfies SectionRequest, transfers);
    this.prepMs = performance.now() - began;
    this.owners = owners;
  }

  private assetId(mesh: THREE.Mesh): number {
    let id = this.registration.get(mesh);
    if (id === undefined) {
      id = this.nextMeshId++;
      this.registration.set(mesh, id);
    }
    return id;
  }

  private receive(result: SectionResponse): void {
    if (result.id !== this.serial || this.input === null) return;
    if (!result.ok) { this.fail(); return; }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(result.fill, 3));
    const lines = new LineSegmentsGeometry().setPositions(result.lines);
    this.replaceGeometry(geometry, lines);
    this.cap.visible = result.fill.length > 0;
    this.curve.visible = result.lines.length > 0;
    this.ids = result.ids;
    this.ends = result.ends;
    this.root.visible = this.cap.visible || this.curve.visible;
    this.shownRevision = this.input.revision;
    this.status = "ready";
    this.elapsedMs = performance.now() - this.queriedAt;
    this.invalidate();
  }

  private replaceGeometry(geometry: THREE.BufferGeometry, lines: LineSegmentsGeometry): void {
    this.cap.geometry.dispose();
    this.curve.geometry.dispose();
    this.cap.geometry = geometry;
    this.curve.geometry = lines;
  }
}

function rangeIndex(ends: Uint32Array, triangle: number): number {
  let left = 0, right = ends.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (triangle < ends[mid]) right = mid;
    else left = mid + 1;
  }
  return left;
}

function collectParts(id: number, input: Input, assetId: (mesh: THREE.Mesh) => number,
  registered: ReadonlyMap<number, number>): Prepared {
  const result: Prepared = { id, planes: input.planes.map(plane => [...plane.normal.toArray(), plane.constant] as CutPlane),
    meshes: [], parts: [], discard: [], owners: new Map(), transfers: [] };
  const scratch = new THREE.Box3(), box = new THREE.Box3(), local = new THREE.Matrix4(), world = new THREE.Matrix4();
  for (const model of input.models) {
    if (!model.root.visible) continue;
    for (const [partIndex, { mesh }] of model.parts.entries()) {
      if (!isVisible(mesh) || !mesh.geometry.hasAttribute("position")) continue;
      mesh.updateWorldMatrix(true, false);
      const broad = partBounds(mesh, scratch);
      if (!input.planes.some(plane => straddles(broad, plane))) continue;
      const meshId = assetId(mesh);
      let accepted = false;
      const count = mesh instanceof THREE.InstancedMesh ? mesh.count : 1;
      for (let i = 0; i < count; i++) {
        world.copy(mesh.matrixWorld);
        if (mesh instanceof THREE.InstancedMesh) {
          mesh.getMatrixAt(i, local);
          world.multiply(local);
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          box.copy(mesh.geometry.boundingBox!).applyMatrix4(world);
        } else box.copy(broad);
        const planes = input.planes.flatMap((plane, index) => straddles(box, plane) ? [index] : []);
        if (!planes.length) continue;
        accepted = true;
        const tolerance = Math.max(1e-7, Math.abs(box.min.x), Math.abs(box.min.y), Math.abs(box.min.z),
          Math.abs(box.max.x), Math.abs(box.max.y), Math.abs(box.max.z)) * 2e-7;
        result.parts.push({ id: meshId, matrix: world.toArray(), planes, tolerance: Math.max(1e-7, tolerance),
          fill: input.mode === "fill" && !model.appearance.ghosted.has(mesh) });
      }
      if (!accepted) continue;
      result.owners.set(meshId, { modelId: model.id, partIndex, mesh });
      if (!registered.has(meshId)) {
        const source = copyMesh(meshId, mesh);
        result.meshes.push(source);
        result.transfers.push(source.positions.buffer);
        if (source.indices) result.transfers.push(source.indices.buffer);
      }
    }
  }
  return result;
}

function straddles({ min, max }: THREE.Box3, plane: THREE.Plane): boolean {
  const { x, y, z } = plane.normal;
  const high = x * (x >= 0 ? max.x : min.x) + y * (y >= 0 ? max.y : min.y) + z * (z >= 0 ? max.z : min.z) + plane.constant;
  const low = x * (x >= 0 ? min.x : max.x) + y * (y >= 0 ? min.y : max.y) + z * (z >= 0 ? min.z : max.z) + plane.constant;
  return low < -1e-7 && high > 1e-7;
}

function copyMesh(id: number, mesh: THREE.Mesh): SectionMesh {
  const geometry = mesh.geometry, attribute = geometry.getAttribute("position");
  let positions: Float32Array<ArrayBuffer>;
  if (attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float32Array && attribute.itemSize === 3) {
    positions = attribute.array.slice();
  } else {
    positions = new Float32Array(attribute.count * 3);
    const point = new THREE.Vector3();
    for (let i = 0; i < attribute.count; i++) mesh.getVertexPosition(i, point).toArray(positions, i * 3);
  }
  const index = geometry.index?.array;
  const indices = index instanceof Uint16Array || index instanceof Uint32Array
    ? index.slice() : index ? Uint32Array.from(index) : null;
  return { id, positions, indices, closed: isClosedCadSurface(geometry) ? true : undefined };
}
