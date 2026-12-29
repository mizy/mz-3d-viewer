import * as THREE from "three/webgpu";
import { Fn, If, storage, uint, uniform, vec4 } from "three/tsl";

const maxPixelError = 4;

/** @entry Select one range of [coarse | full]. The CPU never waits for the chosen index count. */
export function createLodSelection(sphere: THREE.Sphere, coarse: number, full: number, error: number) {
  const commands = new THREE.IndirectStorageBufferAttribute(new Uint32Array(5), 1);
  const draw = storage(commands, "uint", 5);
  const modelView = uniform(new THREE.Matrix4());
  const view = uniform(new THREE.Vector4());
  const center = uniform(sphere.center.clone());
  const kernel = Fn(() => {
    const depth = modelView.mul(vec4(center, 1)).z.negate().sub(view.x.mul(sphere.radius));
    const distance = view.w.equal(0).select(depth, 1);
    const projected = view.x.mul(error).mul(view.y).mul(view.z);
    draw.element(0).assign(uint(full));
    draw.element(1).assign(uint(1));
    draw.element(2).assign(uint(coarse));
    // Compare without dividing by depth. Inside the bounding sphere keep full detail.
    If(distance.greaterThan(0).and(projected.lessThanEqual(distance.mul(2 * maxPixelError))), () => {
      draw.element(0).assign(uint(coarse));
      draw.element(2).assign(uint(0));
    });
  })().compute(1);
  return {
    bindAll(geometry: THREE.BufferGeometry) { geometry.setIndirect(commands); },
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, mesh: THREE.Object3D) {
      mesh.updateWorldMatrix(true, false);
      camera.updateWorldMatrix(true, false);
      modelView.value.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      const projection = camera.projectionMatrix.elements;
      view.value.set(mesh.matrixWorld.getMaxScaleOnAxis(), renderer.domElement.height, Math.abs(projection[5]), projection[15]);
      renderer.compute(kernel);
    },
    dispose() {
      kernel.dispose();
      commands.dispose();
    }
  };
}
