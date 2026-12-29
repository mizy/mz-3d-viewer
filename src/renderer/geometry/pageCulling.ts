import * as THREE from "three/webgpu";
import { createRangeCulling } from "./cadFrustum";
import { pageSlots } from "./protocol";

const stride = pageSlots * 8;
type Page = { mesh: THREE.Mesh; motion?: THREE.BufferGeometry; boxes?: Float32Array };

/** A single dispatch covers all page draws. Refresh world bounds only on transform or LOD changes. */
export function createPageCulling(pages: readonly Page[]) {
  const world = new Float32Array(pages.length * stride);
  const cull = createRangeCulling(world, true);
  const previous = new Map<Page, THREE.Matrix4>();
  const box = new THREE.Box3();
  const union = new THREE.Box3();
  const sphere = new THREE.Sphere();
  function refresh(page: Page, index: number) {
    const { mesh, motion, boxes } = page;
    if (!boxes || !motion) return false;
    mesh.updateWorldMatrix(true, false);
    if (previous.get(page)?.equals(mesh.matrixWorld)) return false;
    previous.set(page, mesh.matrixWorld.clone());
    cull.bind(motion, index);
    const first = index * stride;
    world.set(boxes, first);
    union.makeEmpty();
    for (let i = 0; i < stride - 8; i += 8) {
      if (!boxes[i + 7]) continue;
      box.min.fromArray(boxes, i);
      box.max.fromArray(boxes, i + 4);
      box.applyMatrix4(mesh.matrixWorld);
      union.union(box);
      box.min.toArray(world, first + i);
      box.max.toArray(world, first + i + 4);
    }
    union.getBoundingSphere(sphere);
    const meta = first + stride - 8;
    sphere.center.toArray(world, meta);
    world[meta + 3] = sphere.radius;
    const scale = mesh.matrixWorld.getMaxScaleOnAxis();
    world[meta + 4] *= scale;
    world[meta + 5] *= scale;
    return true;
  }
  return {
    commands: cull.commands,
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, errorPx: number) {
      let dirty = false;
      for (const [i, page] of pages.entries()) if (refresh(page, i)) dirty = true;
      if (dirty) cull.invalidate();
      cull.update(renderer, camera, undefined, errorPx);
    },
    dispose: cull.dispose
  };
}
