import * as THREE from "three/webgpu";
import { Fn, If, Loop, abs, bool, dot, instanceIndex, storage, uint, uniform, vec4, uniformArray } from "three/tsl";
import { meshletsPerDraw as slots, pageSlots } from "./protocol";

const words = 5; // drawIndexedIndirect

type Group = { parts: THREE.Mesh[]; offsets: number[] };

/** Keep a single contiguous draw per batch. Interior gaps cost triangles but never require index uploads. */
export function createCadFrustum(groups: readonly Group[]) {
  const data = new Float32Array(groups.length * slots * 8);
  for (const [batch, group] of groups.entries()) {
    // Each compute slot conservatively covers a contiguous run, even for thousands of parts.
    const stride = Math.ceil(group.parts.length / slots);
    const box = new THREE.Box3();
    for (let start = 0; start < group.parts.length; start += stride) {
      const end = Math.min(start + stride, group.parts.length);
      box.makeEmpty();
      for (let i = start; i < end; i++) box.union(group.parts[i].geometry.boundingBox!);
      const offset = (batch * slots + start / stride) * 8;
      box.min.toArray(data, offset);
      data[offset + 3] = group.offsets[start];
      box.max.toArray(data, offset + 4);
      data[offset + 7] = group.offsets[end];
    }
  }
  return createRangeCulling(data);
}

/** Eight words per slot: min.xyz, first index, max.xyz, exclusive end. Zero-pad the last draw. */
export function createRangeCulling(data: Float32Array, adaptive = false) {
  const stride = adaptive ? pageSlots : slots;
  const count = data.length / (stride * 8);
  const view = uniform(new THREE.Matrix4());
  const projectionScale = uniform(new THREE.Vector3());
  const bounds = new THREE.StorageBufferAttribute(data, 4);
  const commands = new THREE.IndirectStorageBufferAttribute(new Uint32Array(count * words), 1);
  const boxes = storage(bounds, "vec4", bounds.count).toReadOnly();
  const draws = storage(commands, "uint", commands.count);
  const planes = Array.from({ length: 6 }, () => new THREE.Vector4());
  const clip = uniformArray<"vec4">(planes, "vec4");
  const kernel = Fn(() => {
    const first = uint(0).toVar();
    const end = uint(0).toVar();
    const start = instanceIndex.mul(stride).toVar();
    if (adaptive) {
      const meta = start.add(stride - 1).mul(2);
      const sphere = boxes.element(meta).toVar();
      const errors = boxes.element(meta.add(1)).toVar();
      const near = view.mul(vec4(sphere.xyz, 1)).z.negate().sub(sphere.w);
      const distance = projectionScale.y.equal(0).select(near, 1);
      // Prefer the coarsest level below the projected error limit. Inside the sphere use exact.
      const budget = distance.mul(projectionScale.z);
      const fine = errors.y.mul(projectionScale.x).lessThanEqual(budget).select(uint(slots), uint(2 * slots));
      const level = errors.x.mul(projectionScale.x).lessThanEqual(budget).select(uint(0), fine);
      start.addAssign(distance.greaterThan(0).select(level, uint(2 * slots)));
    }
    Loop(slots, ({ i }) => {
      const offset = start.add(uint(i)).mul(2);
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
  })().compute(count);
  const projection = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  return {
    commands,
    invalidate() { bounds.needsUpdate = true; },
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, root?: THREE.Object3D, errorPx = 0) {
      camera.updateWorldMatrix(true, false);
      if (adaptive) {
        const p = camera.projectionMatrix.elements;
        view.value.copy(camera.matrixWorldInverse);
        projectionScale.value.set(Math.abs(p[5]) * renderer.domElement.height / 2, p[15], errorPx);
      }
      root?.updateWorldMatrix(true, false);
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      if (root) projection.multiply(root.matrixWorld);
      frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
      for (const [i, plane] of frustum.planes.entries()) {
        const { x, y, z } = plane.normal;
        planes[i].set(x, y, z, plane.constant);
      }
      renderer.compute(kernel);
    },
    bindAll(geometry: THREE.BufferGeometry) {
      geometry.setIndirect(commands, Array.from({ length: count }, (_, i) => i * words * Uint32Array.BYTES_PER_ELEMENT));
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
