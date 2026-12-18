import * as THREE from "three/webgpu";
import { Fn, If, Loop, abs, bool, dot, instanceIndex, storage, uint, uniformArray } from "three/tsl";

const slots = 32; // packCadBatches cap, ordered along the longest axis
const words = 5; // drawIndexedIndirect

type Group = { parts: THREE.Mesh[]; offsets: number[] };

/** Keep a single contiguous draw per batch. Interior gaps cost triangles but never require index uploads. */
export function createCadFrustum(groups: readonly Group[]) {
  const data = new Float32Array(groups.length * slots * 8);
  for (const [batch, group] of groups.entries()) {
    for (const [slot, part] of group.parts.entries()) {
      const box = part.geometry.boundingBox!;
      const offset = (batch * slots + slot) * 8;
      box.min.toArray(data, offset);
      data[offset + 3] = group.offsets[slot];
      box.max.toArray(data, offset + 4);
      data[offset + 7] = group.offsets[slot + 1];
    }
  }
  const bounds = new THREE.StorageBufferAttribute(data, 4);
  const commands = new THREE.IndirectStorageBufferAttribute(new Uint32Array(groups.length * words), 1);
  const boxes = storage(bounds, "vec4", bounds.count).toReadOnly();
  const draws = storage(commands, "uint", commands.count);
  const planes = Array.from({ length: 6 }, () => new THREE.Vector4());
  const clip = uniformArray<"vec4">(planes, "vec4");
  const kernel = Fn(() => {
    const first = uint(0).toVar();
    const end = uint(0).toVar();
    Loop(slots, ({ i }) => {
      const offset = instanceIndex.mul(slots).add(uint(i)).mul(2);
      const low = boxes.element(offset).toVar();
      const high = boxes.element(offset.add(1)).toVar();
      If(high.w.greaterThan(0), () => {
        const center = low.xyz.add(high.xyz).mul(0.5);
        const extent = high.xyz.sub(low.xyz).mul(0.5);
        const visible = bool(true).toVar();
        for (let plane = 0; plane < 6; plane++) {
          const p = clip.element(plane);
          const radius = dot(abs(p.xyz), extent);
          const distance = dot(p.xyz, center).add(p.w);
          // Round conservatively at a plane, especially with large CAD coordinates.
          const margin = dot(abs(p.xyz), abs(center)).add(abs(p.w)).add(radius).add(1).mul(1e-6);
          visible.assign(visible.and(distance.add(radius).add(margin).greaterThanEqual(0)));
        }
        If(visible, () => {
          If(end.equal(0), () => { first.assign(uint(low.w)); });
          end.assign(uint(high.w));
        });
      });
    });
    const base = instanceIndex.mul(words);
    draws.element(base).assign(end.sub(first));
    draws.element(base.add(1)).assign(uint(1));
    draws.element(base.add(2)).assign(first);
    // baseVertex and firstInstance stay zero.
  })().compute(groups.length);
  const projection = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  return {
    commands,
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, root: THREE.Object3D) {
      camera.updateWorldMatrix(true, false);
      root.updateWorldMatrix(true, false);
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(root.matrixWorld);
      frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
      for (const [i, plane] of frustum.planes.entries()) {
        const { x, y, z } = plane.normal;
        planes[i].set(x, y, z, plane.constant);
      }
      renderer.compute(kernel);
    },
    bind(geometry: THREE.BufferGeometry, batch: number) {
      geometry.setIndirect(commands, batch * words * Uint32Array.BYTES_PER_ELEMENT);
    },
    dispose() {
      kernel.dispose();
      bounds.dispose();
      commands.dispose();
    }
  };
}
