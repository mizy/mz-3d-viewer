import * as THREE from "three/webgpu";
import { LineSegments2 } from "three/addons/lines/webgpu/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import type { PackedCadEdges } from "./buildEdges";

/** Keep one CAD boundary draw when only some members are visible. Source lines still own exact picks. */
export class CadEdgeBatch {
  readonly line: LineSegments2;
  private readonly full: LineSegmentsGeometry;
  private readonly offsets = [0];
  private readonly visible: number[] = [];
  private previous: number[] = [];
  private subset?: { geometry: LineSegmentsGeometry; buffer: THREE.InstancedInterleavedBuffer };
  private readonly positions: Float32Array;
  private readonly members: readonly LineSegments2[];

  constructor(private readonly root: THREE.Object3D, private readonly parts: THREE.Group, packed: PackedCadEdges) {
    const { positions, members } = packed;
    this.positions = positions;
    this.members = members;
    this.full = new LineSegmentsGeometry().setPositions(positions);
    const first = members[0];
    this.line = new LineSegments2(this.full, first.material);
    this.line.renderOrder = first.renderOrder;
    this.line.matrixWorldAutoUpdate = this.line.matrixAutoUpdate = false;
    this.line.matrixWorld = root.matrixWorld;
    this.line.visible = false;
    for (const member of members) this.offsets.push(this.offsets[this.offsets.length - 1] + member.geometry.instanceCount * 6);
  }

  begin(): void {
    if (!this.parts.visible || !this.root.visible) return;
    this.visible.length = 0;
    for (let index = 0; index < this.members.length; index++) {
      const member = this.members[index];
      if (!member.visible) continue;
      if (!member.matrixWorld.equals(this.line.matrixWorld)) return;
      this.visible.push(index);
    }
    if (this.visible.length < 2) return;
    this.line.geometry = this.visible.length === this.members.length ? this.full : this.visibleGeometry();
    for (const index of this.visible) this.members[index].visible = false;
    this.line.visible = true;
  }

  end(): void {
    if (!this.line.visible) return;
    this.line.visible = false;
    for (const index of this.visible) this.members[index].visible = true;
  }

  dispose(): void {
    this.line.removeFromParent();
    this.full.dispose();
    this.subset?.geometry.dispose();
  }

  private visibleGeometry(): LineSegmentsGeometry {
    let subset = this.subset;
    if (subset && this.previous.length === this.visible.length &&
        this.visible.every((member, i) => member === this.previous[i])) {
      return subset.geometry;
    }
    let length = 0;
    for (const index of this.visible) length += this.offsets[index + 1] - this.offsets[index];
    const capacity = subset?.buffer.array.length ?? 0;
    if (!subset || capacity < length) {
      const grown = Math.min(this.positions.length, Math.ceil((capacity / 6) * 1.5) * 6);
      subset?.geometry.dispose();
      subset = this.createSubset(Math.max(length, grown));
      this.subset = subset;
    }
    const array = subset.buffer.array as Float32Array;
    let offset = 0;
    for (const index of this.visible) {
      const slice = this.positions.subarray(this.offsets[index], this.offsets[index + 1]);
      array.set(slice, offset);
      offset += slice.length;
    }
    this.previous = this.visible.slice();
    subset.buffer.clearUpdateRanges();
    subset.buffer.addUpdateRange(0, length);
    subset.buffer.needsUpdate = true;
    subset.geometry.instanceCount = length / 6;
    return subset.geometry;
  }

  private createSubset(capacity: number) {
    const geometry = new LineSegmentsGeometry();
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity), 6, 1);
    buffer.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("instanceStart", new THREE.InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute("instanceEnd", new THREE.InterleavedBufferAttribute(buffer, 3, 3));
    geometry.boundingBox = this.full.boundingBox;
    geometry.boundingSphere = this.full.boundingSphere;
    return { geometry, buffer };
  }
}
