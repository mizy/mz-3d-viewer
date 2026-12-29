import * as THREE from "three/webgpu";
import { SpatialIndex, type Bounds } from "../../data";
import { PageResidency } from "./pageResidency";

type Transform = { pages: Map<object, THREE.Box3>; last?: THREE.Matrix4 };

export function pageBox(bounds: Bounds, box = new THREE.Box3()) {
  box.min.fromArray(bounds);
  box.max.fromArray(bounds, 3);
  return box;
}

/** One spatial query and residency ledger per viewport, independent of the page payload. */
export class PageRegistry extends PageResidency {
  private readonly index = new SpatialIndex<object>();
  private readonly transforms = new Map<THREE.Object3D, Transform>();
  private readonly owners = new WeakMap<object, THREE.Object3D>();
  private readonly visible = new Set<object>();
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly box = new THREE.Box3();

  track(key: object, bounds: Bounds, object?: THREE.Object3D) {
    this.index.set(key, bounds);
    if (object) {
      let group = this.transforms.get(object);
      if (!group) this.transforms.set(object, group = { pages: new Map() });
      group.last = undefined;
      group.pages.set(key, pageBox(bounds));
      this.owners.set(key, object);
    }
  }

  untrack(key: object) {
    const object = this.owners.get(key);
    this.index.delete(key);
    this.visible.delete(key);
    if (object) {
      this.owners.delete(key);
      const pages = this.transforms.get(object)?.pages;
      pages?.delete(key);
      if (!pages?.size) this.transforms.delete(object);
    }
    this.forget(key);
  }

  select(camera: THREE.Camera) {
    if (!this.index.size) return;
    camera.updateWorldMatrix(true, false);
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix, camera.coordinateSystem, camera.reversedDepth);
    for (const [object, group] of this.transforms) {
      object.updateWorldMatrix(true, false);
      if (group.last?.equals(object.matrixWorld)) continue;
      (group.last ??= new THREE.Matrix4()).copy(object.matrixWorld);
      for (const [key, local] of group.pages) {
        const { min, max } = this.box.copy(local).applyMatrix4(object.matrixWorld);
        this.index.set(key, [min.x, min.y, min.z, max.x, max.y, max.z]);
      }
    }
    this.visible.clear();
    this.index.query(bounds => this.frustum.intersectsBox(pageBox(bounds, this.box)), key => this.visible.add(key));
  }

  get candidates(): ReadonlySet<object> { return this.visible; }
  inView(key: object) { return this.visible.has(key); }
  get trackedPages() { return this.index.size; }
  get visiblePages() { return this.visible.size; }
}
