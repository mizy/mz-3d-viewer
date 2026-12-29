import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";

/** Shader inputs live in normalized field coordinates for both methods. */
export class FieldUniforms {
  readonly density = uniform(1);
  readonly planes = Array.from({ length: 3 }, () => uniform(new THREE.Vector4(0, 0, 0, 1)));
  readonly forward = uniform(new THREE.Vector3());
  readonly right = uniform(new THREE.Vector3());
  private readonly local = new THREE.Matrix4();
  private readonly plane = new THREE.Plane();

  update(root: THREE.Object3D, camera: THREE.Camera, planes: THREE.Plane[]): void {
    root.updateWorldMatrix(true, false);
    camera.updateWorldMatrix(true, false);
    this.local.copy(root.matrixWorld).invert();
    for (const [i, node] of this.planes.entries()) {
      if (!planes[i]) node.value.set(0, 0, 0, 1);
      else {
        const { normal, constant } = this.plane.copy(planes[i]).applyMatrix4(this.local);
        node.value.set(normal.x, normal.y, normal.z, constant);
      }
    }
    this.local.multiply(camera.matrixWorld);
    this.forward.value.set(0, 0, -1).transformDirection(this.local);
    this.right.value.set(1, 0, 0).transformDirection(this.local);
  }
}

export function fieldMaterial() {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.userData["volume"] = true;
  return material;
}
