import * as THREE from "three/webgpu";
import { BitonicSort } from "three/addons/gpgpu/BitonicSort.js";
import { Fn, If, uniform, dot, exp, instanceIndex, max, positionGeometry, storage, uint, varying, vec3, vec4 } from "three/tsl";
import type { Bounds } from "../../data";
import { fieldMaterial, type FieldUniforms } from "./shading";

// Three's sort helper owns scratch storage and dispatch nodes but exposes no aggregate dispose().
function releaseSort(sort: BitonicSort<"uint">) {
  const resources = sort as BitonicSort<"uint"> & {
    tempBuffer: THREE.StorageBufferNode<"uint">;
    flipGlobalNodes: Record<string, THREE.ComputeNode>;
    disperseGlobalNodes: Record<string, THREE.ComputeNode>;
    disperseLocalNodes: Record<string, THREE.ComputeNode>;
    swapLocalFn: THREE.ComputeNode; setAlgoFn: THREE.ComputeNode; alignFn: THREE.ComputeNode; resetFn: THREE.ComputeNode;
  };
  for (const node of [resources.swapLocalFn, resources.setAlgoFn, resources.alignFn, resources.resetFn,
    ...Object.values(resources.flipGlobalNodes), ...Object.values(resources.disperseGlobalNodes),
    ...Object.values(resources.disperseLocalNodes)]) node.dispose();
  resources.tempBuffer.value.dispose();
  resources.infoStorage.value.dispose();
}

/** @entry Back-to-front GPU keys, one instanced quad per anisotropic kernel. No CPU sort/readback. */
export function createGaussian(kernels: Float32Array, inputs: FieldUniforms, gpu: THREE.WebGPURenderer, bounds?: Bounds) {
  const count = kernels.length / 12;
  if (count > 4096) throw new RangeError("Vortex keys support up to 4096 kernels");
  const packed = new THREE.StorageBufferAttribute(kernels, 4);
  const data = storage(packed, "vec4", packed.count).toReadOnly();
  const keys = new THREE.StorageBufferAttribute(new Uint32Array(4096), 1);
  const order = storage(keys, "uint", keys.count);
  const sorted = storage(keys, "uint", keys.count).toReadOnly();
  const sorter = new BitonicSort(gpu, order);
  const { forward, right } = inputs;
  const box = bounds && new THREE.Box3(new THREE.Vector3().fromArray(bounds), new THREE.Vector3().fromArray(bounds, 3));
  const sphere = box?.getBoundingSphere(new THREE.Sphere()) ?? new THREE.Sphere(new THREE.Vector3(), 2);
  const origin = uniform(sphere.center);
  const depthScale = uniform(-0.5 / Math.max(sphere.radius, 1e-8));
  const project = Fn(() => {
    const key = order.element(instanceIndex);
    key.assign(uint(0xffffffff));
    If(instanceIndex.lessThan(uint(count)), () => {
      const center = data.element(instanceIndex.mul(3)).xyz;
      const z = dot(center.sub(origin), forward).mul(depthScale).add(0.5).clamp();
      key.assign(uint(z.mul(1048574)).shiftLeft(12).bitOr(instanceIndex));
    });
  })().compute(keys.count);
  const material = fieldMaterial();
  const base = sorted.element(instanceIndex).bitAnd(4095).mul(3);
  const center = data.element(base);
  const axis = data.element(base.add(1));
  const tint = varying(data.element(base.add(2)));
  const uv = varying(positionGeometry.xy.mul(3.2));
  const major = axis.xyz.sub(forward.mul(dot(axis.xyz, forward)));
  const variance = axis.w.pow(2).sub(center.w.pow(2));
  const length = center.w.pow(2).add(variance.mul(major.dot(major))).sqrt();
  const thickness = varying(center.w.mul(axis.w).div(length));
  const tangent = major.length().greaterThan(1e-5).select(major.normalize(), right);
  const position = center.xyz.add(tangent.mul(positionGeometry.x.mul(length).mul(3.2)))
    .add(tangent.cross(forward).mul(positionGeometry.y.mul(center.w).mul(3.2)));
  const point = varying(position);
  material.positionNode = position;
  material.colorNode = Fn(() => {
    const r2 = dot(uv, uv);
    const visible = inputs.planes.map(p => dot(p, vec4(point, 1)).greaterThanEqual(0));
    const inside = visible[0].and(visible[1]).and(visible[2]).and(r2.lessThan(10.24));
    const extinction = exp(r2.mul(-0.5)).mul(thickness).mul(2.506628).mul(tint.w).mul(inputs.density);
    return vec4(vec3(tint.rgb), inside.select(exp(max(extinction, 0).negate()).oneMinus(), 0));
  })();
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(2, 2);
  geometry.setAttribute("position", quad.attributes.position);
  geometry.setIndex(quad.index);
  geometry.instanceCount = count;
  geometry.boundingSphere = sphere;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const previous = new THREE.Vector3();
  return {
    mesh,
    prepare() {
      if (previous.distanceToSquared(forward.value) < 1e-12) return;
      gpu.compute(project);
      sorter.compute(gpu);
      previous.copy(forward.value);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      project.dispose();
      releaseSort(sorter);
      keys.dispose();
      packed.dispose();
    }
  };
}
