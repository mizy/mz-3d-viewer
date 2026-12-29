import type { PageRegistry } from "./pageRegistry";
import type { CadBatchBuffers } from "../../data";
import { createCadFrustum } from "./cadFrustum";
import type { MeshOutline } from "./appearance";
import { createCadFaceMaterial } from "./materials";
import * as THREE from "three/webgpu";

type MemberDraw = {
  surface: THREE.Mesh;
  index: THREE.BufferAttribute;
  scratch?: Uint16Array;
};

type Batch = MemberDraw & {
  parts: THREE.Mesh[];
  /** The worker concatenates the members' indices in precisely this order. */
  original: THREE.Material;
  sourceMaterials: THREE.Material[];
  offsets: number[];
  packed: Uint16Array;
  membership: Uint8Array;
  full: boolean;
  bytes: number;
  selected?: MemberDraw;
};

/** Compact only fragmented membership. Slot count is independent of the GPU culling grid. */
function setMembers({ packed, offsets, membership }: Batch, draw: MemberDraw, kind: number): void {
  const first = membership.indexOf(kind);
  const last = membership.lastIndexOf(kind);
  if (first < 0) return;
  let gap = first;
  while (gap <= last && membership[gap] === kind) gap++;
  if (gap > last) {
    if (draw.index.array !== packed) {
      draw.index.array = packed;
      draw.index.clearUpdateRanges();
      draw.index.needsUpdate = true;
    }
    draw.surface.geometry.setDrawRange(offsets[first], offsets[last + 1] - offsets[first]);
    return;
  }
  draw.scratch ??= new Uint16Array(packed.length);
  draw.index.array = draw.scratch;
  let count = 0;
  for (let slot = first; slot <= last; slot++) {
    if (membership[slot] !== kind) continue;
    const start = offsets[slot], end = offsets[slot + 1];
    draw.scratch.set(packed.subarray(start, end), count);
    count += end - start;
  }
  draw.index.clearUpdateRanges();
  draw.index.addUpdateRange(0, count);
  draw.index.needsUpdate = true;
  draw.surface.geometry.setDrawRange(0, count);
}

/** When the full batch represents every child, update just its shared world transform. */
export class CadSurfaceGroup extends THREE.Group {
  submittingBatches = false;
  override updateMatrixWorld(force?: boolean): void {
    if (this.submittingBatches) this.updateWorldMatrix(false, false);
    else super.updateMatrixWorld(force);
  }
}

/** @entry Draw unchanged CAD surfaces together and keep exact per-part materials for inspection. */
export class CadSurfaceBatches {
  gpuCulling = false;
  private frustum?: ReturnType<typeof createCadFrustum>;
  readonly group = new THREE.Group();
  private readonly vertexMaterial = createCadFaceMaterial([1, 1, 1]);
  private readonly batches: Batch[] = [];
  private readonly members = new WeakSet<THREE.Mesh>();
  contains(mesh: THREE.Mesh) { return this.members.has(mesh); }
  private readonly coveredParts: THREE.Mesh[] = [];

  constructor(private readonly root: THREE.Object3D, source: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[],
    private readonly registry: PageRegistry) {
    this.vertexMaterial.vertexColors = true;
    this.group.visible = false;
    this.group.matrixWorldAutoUpdate = false;
    this.group.matrixWorld = root.matrixWorld;
    this.append(source, buffers);
  }

  append(source: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[]): void {
    this.frustum?.dispose();
    this.frustum = undefined;
    for (const { position, normal, index, bounds, members } of buffers) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
      const attribute = new THREE.BufferAttribute(index, 1);
      geometry.setIndex(attribute);
      const [x0, y0, z0, x1, y1, z1] = bounds;
      geometry.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
      geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
      const parts = members.map(i => source[i]);
      this.registry.track(geometry, bounds, this.root);
      for (const part of parts) this.members.add(part);
      const offsets = [0];
      for (const part of parts) offsets.push(offsets[offsets.length - 1] + part.geometry.index!.count);
      // Batches come from the CAD surface adapter, which owns these per-part standard materials.
      const sourceMaterials = parts.map(part => part.material as THREE.MeshStandardMaterial);
      let original = sourceMaterials[0];
      if (sourceMaterials.some(mat => mat !== original || mat.vertexColors)) {
        const colors = new Float32Array(position.length);
        let offset = 0;
        for (const [slot, part] of parts.entries()) {
          const count = part.geometry.attributes.position.count;
          const source = part.geometry.getAttribute("color");
          if (source) colors.set(source.array, offset);
          else {
            const tint = sourceMaterials[slot].color;
            for (let i = offset; i < offset + count * 3; i += 3) tint.toArray(colors, i);
          }
          offset += count * 3;
        }
        geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        original = this.vertexMaterial;
      }
      const surface = new THREE.Mesh(geometry, original);
      surface.matrixAutoUpdate = false;
      this.group.add(surface);
      this.batches.push({ surface, parts, offsets, original, sourceMaterials, packed: index, index: attribute,
        membership: new Uint8Array(parts.length), full: false,
        bytes: index.byteLength + Object.values(geometry.attributes).reduce((n, a) => n + a.array.byteLength, 0) });
    }
  }

  private beginFull(material: THREE.Material | null): boolean {
    if (!(this.root instanceof CadSurfaceGroup) || !this.batches.length) return false;
    let count = 0;
    for (const batch of this.batches) {
      if (!batch.full) return false;
      for (let i = 0; i < batch.parts.length; i++) {
        const mesh = batch.parts[i];
        if (!mesh.visible || mesh.parent !== this.root || mesh.material !== (material ?? batch.sourceMaterials[i])) return false;
      }
      count += batch.parts.length;
    }
    if (count !== this.root.children.length) return false;
    for (const batch of this.batches) {
      batch.surface.visible = true;
      batch.surface.material = material ?? batch.original;
    }
    this.root.submittingBatches = true;
    this.root.visible = false;
    this.group.visible = true;
    return true;
  }

  begin(material: THREE.Material | null, outlined?: ReadonlyMap<THREE.Object3D, MeshOutline>,
    batchOutlines?: Map<THREE.Object3D, MeshOutline>, allowFull = false): void {
    if (!this.root.visible) return;
    if (allowFull && !outlined?.size && this.beginFull(material)) return;
    for (const batch of this.batches) {
      let ordinary = 0, selected = 0, changed = false;
      let marks: MeshOutline | undefined;
      for (let slot = 0; slot < batch.parts.length; slot++) {
        const part = batch.parts[slot];
        let kind = 0;
        if (part.visible && part.material === (material ?? batch.sourceMaterials[slot])) {
          const outline = outlined?.get(part);
          if (!outline) { kind = 1; ordinary++; }
          else if (batchOutlines && outline.body === "selected" && !outline.marks.length) {
            kind = 2;
            selected++;
            marks = outline;
          }
        }
        if (batch.membership[slot] !== kind) {
          batch.membership[slot] = kind;
          changed = true;
        }
        if (kind) {
          this.coveredParts.push(part);
          part.visible = false;
        }
      }
      batch.full = ordinary === batch.parts.length;
      const base = material ?? batch.original;
      batch.surface.visible = (ordinary | selected) !== 0;
      if (batch.selected) batch.selected.surface.visible = false;
      if (!batch.surface.visible) continue;
      batch.surface.material = base;
      if (changed) setMembers(batch, batch, ordinary ? 1 : 2);
      if (!marks || !batchOutlines) continue;
      if (!ordinary) {
        batchOutlines.set(batch.surface, marks);
      } else {
        const draw = batch.selected ??= this.createSelectedDraw(batch, base);
        draw.surface.material = base;
        draw.surface.visible = true;
        if (changed) setMembers(batch, draw, 2);
        batchOutlines.set(draw.surface, marks);
      }
    }
    this.group.visible = this.coveredParts.length > 0;
  }

  private createSelectedDraw(batch: Batch, material: THREE.Material): MemberDraw {
    const source = batch.surface.geometry;
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
    geometry.boundingBox = source.boundingBox;
    geometry.boundingSphere = source.boundingSphere;
    const index = new THREE.BufferAttribute(batch.packed, 1);
    geometry.setIndex(index);
    const surface = new THREE.Mesh(geometry, material);
    surface.matrixAutoUpdate = false;
    this.group.add(surface);
    return { surface, index };
  }

  /** Keep packed CAD indices and member identity. Only complete ordinary batches can be deferred. */
  admit() {
    if (!this.group.visible) return;
    for (const batch of this.batches) {
      if (!batch.surface.visible) continue;
      const key = batch.surface.geometry;
      if (!this.registry.inView(key)) {
        batch.surface.visible = false;
        if (batch.selected) batch.selected.surface.visible = false;
      } else if (!this.registry.admit(key, batch.bytes, () => key.dispose()) && batch.full) {
        batch.surface.visible = false;
      }
    }
  }

  cull(renderer: THREE.WebGPURenderer, camera: THREE.Camera): void {
    if (!this.group.visible || !this.batches.length) return;
    this.frustum ??= createCadFrustum(this.batches);
    this.frustum.update(renderer, camera, this.root);
    for (const [slot, batch] of this.batches.entries()) {
      // Partial membership can change the index layout. Keep its ordinary draw.
      if (batch.surface.visible && batch.full) {
        this.frustum.bind(batch.surface.geometry, slot);
      }
    }
  }

  end(): void {
    if (this.root instanceof CadSurfaceGroup && this.root.submittingBatches) {
      this.root.submittingBatches = false;
      this.root.visible = true;
    }
    if (this.frustum) for (const batch of this.batches) batch.surface.geometry.setIndirect(null);
    this.group.visible = false;
    for (const part of this.coveredParts) part.visible = true;
    this.coveredParts.length = 0;
  }

  dispose(): void {
    this.frustum?.dispose();
    for (const { surface, selected } of this.batches) {
      this.registry.untrack(surface.geometry);
      surface.geometry.dispose();
      selected?.surface.geometry.dispose();
    }
    this.vertexMaterial.dispose();
    this.group.removeFromParent();
  }
}
