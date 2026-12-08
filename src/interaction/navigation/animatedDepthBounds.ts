import * as THREE from "three/webgpu";

type PoseMesh = { mesh: THREE.Mesh; skin?: SkinBounds };
type SkinBounds = { mesh: THREE.SkinnedMesh; influence: readonly THREE.Box3[]; deltas: readonly THREE.Box3[] };

const isMesh = (object: THREE.Object3D): object is THREE.Mesh => (object as THREE.Mesh).isMesh === true;
const isSkinned = (object: THREE.Object3D): object is THREE.SkinnedMesh => (object as THREE.SkinnedMesh).isSkinnedMesh === true;

/** @entry Enable fresh camera bounds for articulated GLBs and embedded skinned scenes. */
export function hasPoseMeshes(root: THREE.Object3D): boolean {
  let result = false;
  root.traverse(object => {
    if (isSkinned(object)
      || (isMesh(object) && object.morphTargetInfluences?.length)) result = true;
  });
  return result;
}

function collectInfluence(mesh: THREE.SkinnedMesh): SkinBounds | undefined {
  const position = mesh.geometry.getAttribute("position");
  const weights = mesh.geometry.getAttribute("skinWeight");
  const indices = mesh.geometry.getAttribute("skinIndex");
  if (!position || !weights || !indices) return undefined;
  const influence = mesh.skeleton.bones.map(() => new THREE.Box3());
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.set(position.getX(i), position.getY(i), position.getZ(i));
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const weight = weights.getComponent(i, j);
      if (weight === 0) continue;
      const box = influence[indices.getComponent(i, j)];
      if (!(weight > 0) || !box) return undefined;
      box.expandByPoint(point);
      sum += weight;
    }
    // Non-normalized or non-convex blends need the exact vertex path.
    if (Math.abs(sum - 1) > 1e-5) return undefined;
  }
  return { mesh, influence, deltas: collectMorphDeltas(mesh.geometry) };
}

function collectMorphDeltas(geometry: THREE.BufferGeometry): THREE.Box3[] {
  const base = geometry.getAttribute("position");
  const delta = new THREE.Vector3();
  const original = new THREE.Vector3();
  return (geometry.morphAttributes.position ?? []).map(morph => {
    const box = new THREE.Box3();
    for (let i = 0; i < morph.count; i++) {
      delta.set(morph.getX(i), morph.getY(i), morph.getZ(i));
      if (!geometry.morphTargetsRelative) delta.sub(original.set(base.getX(i), base.getY(i), base.getZ(i)));
      box.expandByPoint(delta);
    }
    return box;
  });
}

/** Pose-aware near/far, without rescanning vertices every frame for standard skinning. */
export class AnimatedDepthBounds {
  readonly world = new THREE.Box3();
  private readonly sources = new WeakMap<THREE.Mesh, PoseMesh>();
  private readonly savedCulling = new Map<THREE.Mesh, boolean>();
  private readonly part = new THREE.Box3();
  private readonly prefix = new THREE.Matrix4();
  private readonly transform = new THREE.Matrix4();
  private readonly point = new THREE.Vector3();
  private readonly deltaMin = new THREE.Vector3();
  private readonly deltaMax = new THREE.Vector3();

  update(root: THREE.Object3D): THREE.Box3 {
    this.world.makeEmpty();
    // SkinnedMesh.updateMatrixWorld also refreshes bindMatrixInverse in AttachedBindMode.
    root.updateMatrixWorld(true);
    root.traverseVisible(object => {
      if (!(isMesh(object))) return;
      let source = this.sources.get(object);
      if (!source) {
        const skin = isSkinned(object) ? collectInfluence(object) : undefined;
        source = { mesh: object, skin };
        this.sources.set(object, source);
        if (isSkinned(object) || object.morphTargetInfluences?.length) {
          // Three's cached rest-pose sphere otherwise discards the entire moving mesh.
          this.savedCulling.set(object, object.frustumCulled);
          object.frustumCulled = false;
        }
      }
      this.include(source);
    });
    return this.world;
  }

  private include({ mesh, skin }: PoseMesh): void {
    const morphing = mesh.morphTargetInfluences?.some(weight => weight !== 0);
    if (skin) {
      this.deltaMin.set(0, 0, 0);
      this.deltaMax.set(0, 0, 0);
      for (const [i, delta] of skin.deltas.entries()) {
        const weight = mesh.morphTargetInfluences?.[i] ?? 0;
        if (!weight || delta.isEmpty()) continue;
        this.deltaMin.addScaledVector(weight < 0 ? delta.max : delta.min, weight);
        this.deltaMax.addScaledVector(weight < 0 ? delta.min : delta.max, weight);
      }
      const { bindMatrix, bindMatrixInverse, skeleton } = skin.mesh;
      this.prefix.multiplyMatrices(mesh.matrixWorld, bindMatrixInverse);
      for (const [i, box] of skin.influence.entries()) {
        if (box.isEmpty()) continue;
        this.transform.copy(this.prefix).multiply(skeleton.bones[i].matrixWorld)
          .multiply(skeleton.boneInverses[i]).multiply(bindMatrix);
        this.part.copy(box);
        this.part.min.add(this.deltaMin);
        this.part.max.add(this.deltaMax);
        this.world.union(this.part.applyMatrix4(this.transform));
      }
      return;
    }
    if (isSkinned(mesh) || morphing) {
      const count = mesh.geometry.getAttribute("position")?.count ?? 0;
      for (let i = 0; i < count; i++) {
        mesh.getVertexPosition(i, this.point);
        this.world.expandByPoint(this.point.applyMatrix4(mesh.matrixWorld));
      }
      return;
    }
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) this.world.union(this.part.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld));
  }

  dispose(): void {
    for (const [mesh, value] of this.savedCulling) mesh.frustumCulled = value;
    this.savedCulling.clear();
  }
}
