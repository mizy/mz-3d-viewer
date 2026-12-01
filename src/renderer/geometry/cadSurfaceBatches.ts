import { createCadFaceMaterial } from "./materials";
import * as THREE from "three/webgpu";
import type { CadBatchBuffers } from "../../data/arrays/surface";

type Batch = {
  surface: THREE.Mesh;
  parts: THREE.Mesh[];
  /** The worker concatenates the members' indices in precisely this order. */
  original: THREE.Material;
  sourceMaterials: THREE.Material[];
  offsets: number[];
  packed: Uint16Array;
  index: THREE.BufferAttribute;
  scratch?: Uint16Array;
  mask: number;
};

/** Set one indexed draw for the visible members. Only batches with a changed mask need work. */
function setMembers(batch: Batch, mask: number): void {
  if (mask === batch.mask) return;
  batch.mask = mask;
  // The worker caps each batch at 32 parts. The mask is an unsigned 32-bit word.
  const first = 31 - Math.clz32(mask & -mask);
  const last = 31 - Math.clz32(mask);
  const span = last - first + 1;
  if ((mask >>> first) === (0xffffffff >>> (32 - span))) {
    // Includes the all-visible, isolate, and leading/trailing hidden member cases.
    if (batch.index.array !== batch.packed) {
      batch.index.array = batch.packed;
      batch.index.clearUpdateRanges();
      batch.index.needsUpdate = true;
    }
    batch.surface.geometry.setDrawRange(batch.offsets[first], batch.offsets[last + 1] - batch.offsets[first]);
    return;
  }

  // Keep the CPU cache immutable. Only a fragmented batch needs private scratch indices.
  batch.scratch ??= new Uint16Array(batch.packed.length);
  batch.index.array = batch.scratch;
  let count = 0;
  for (let slot = first; slot <= last; slot++) {
    if ((mask & (1 << slot)) === 0) continue;
    const start = batch.offsets[slot], end = batch.offsets[slot + 1];
    batch.scratch.set(batch.packed.subarray(start, end), count);
    count += end - start;
  }
  batch.index.clearUpdateRanges();
  batch.index.addUpdateRange(0, count);
  batch.index.needsUpdate = true;
  batch.surface.geometry.setDrawRange(0, count);
}

/** @entry Draw unchanged CAD surfaces together and keep exact per-part materials for inspection. */
export class CadSurfaceBatches {
  readonly group = new THREE.Group();
  private readonly vertexMaterial = createCadFaceMaterial([1, 1, 1]);
  private readonly batches: Batch[] = [];
  private readonly coveredParts: THREE.Mesh[] = [];

  constructor(private readonly root: THREE.Object3D, source: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[]) {
    this.vertexMaterial.vertexColors = true;
    this.group.visible = false;
    this.group.matrixWorldAutoUpdate = false;
    this.group.matrixWorld = root.matrixWorld;
    this.append(source, buffers);
  }

  append(source: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[]): void {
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
      this.batches.push({ surface, parts, offsets, original, sourceMaterials, packed: index, index: attribute, mask: 0 });
    }
  }

  begin(material: THREE.Material | null, outlined?: ReadonlyMap<THREE.Object3D, unknown>): void {
    if (!this.root.visible) return;
    for (const batch of this.batches) {
      let mask = 0;
      for (let slot = 0; slot < batch.parts.length; slot++) {
        const part = batch.parts[slot];
        // Hidden meshes stay hidden. Selected/hovered meshes draw their original exact face groups.
        if (!part.visible || part.material !== (material ?? batch.sourceMaterials[slot]) || outlined?.has(part)) continue;
        mask |= 1 << slot;
        this.coveredParts.push(part);
        part.visible = false;
      }
      batch.surface.visible = mask !== 0;
      if (mask === 0) continue;
      batch.surface.material = material ?? batch.original;
      setMembers(batch, mask >>> 0);
    }
    this.group.visible = this.coveredParts.length > 0;
  }

  end(): void {
    this.group.visible = false;
    for (const part of this.coveredParts) part.visible = true;
    this.coveredParts.length = 0;
  }

  dispose(): void {
    for (const { surface } of this.batches) surface.geometry.dispose();
    this.vertexMaterial.dispose();
    this.group.removeFromParent();
  }
}
