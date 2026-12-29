import { deferGeometry } from "../../data";
import type { SurfaceDataset, AssemblyEntry, SurfacePart } from "../../data";
import type { ParsedModel } from "../../loaders";
import * as THREE from "three/webgpu";
import { partMeshes } from "./explode";

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
function xyz(attribute: Attribute): Float32Array {
  if (attribute instanceof THREE.BufferAttribute && attribute.itemSize === 3 &&
      !attribute.normalized && attribute.array instanceof Float32Array) return attribute.array;
  const array = new Float32Array(attribute.count * 3);
  for (let i = 0; i < attribute.count; i++) {
    array[i * 3] = attribute.getX(i);
    array[i * 3 + 1] = attribute.getY(i);
    array[i * 3 + 2] = attribute.getZ(i);
  }
  return array;
}

function scenePath(mesh: THREE.Mesh, root: THREE.Object3D): AssemblyEntry[] | undefined {
  const parents: AssemblyEntry[] = [];
  for (let node = mesh.parent; mesh !== root && node; node = node.parent) {
    if (node.name || (node !== root && node.children.length > 1)) parents.push({ id: node.id, name: node.name });
    if (node === root) break;
  }
  if (!parents.length) return undefined;
  parents.reverse();
  parents.push({ id: mesh.id, name: mesh.name });
  return parents;
}

/** Import adapter for Three codecs. Keep render hierarchy and materials alongside a local-space CPU surface catalog. */
export function importedSurfaceData(model: ParsedModel, signal?: AbortSignal): SurfaceDataset {
  signal?.throwIfAborted();
  const shared = new Map<THREE.BufferGeometry, Pick<SurfacePart, "position" | "normal" | "index" | "bounds">>();
  model.root.updateWorldMatrix(true, true);
  const meshes = partMeshes(model.root);
  const parts = meshes.map((mesh): SurfacePart => {
    const geometry = mesh.geometry;
    let buffers = shared.get(geometry);
    if (!buffers) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      const index = geometry.index?.array;
      const normal = geometry.getAttribute("normal");
      buffers = { position: xyz(geometry.getAttribute("position")), normal: normal ? xyz(normal) : null,
        index: !index ? null : index instanceof Uint32Array || index instanceof Uint16Array ? index : Uint32Array.from(index),
        bounds: [min.x, min.y, min.z, max.x, max.y, max.z] };
      shared.set(geometry, buffers);
    }
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const tint = material && "color" in material && material.color instanceof THREE.Color ? material.color : null;
    return { ...buffers, name: mesh.name, assemblyPath: scenePath(mesh, model.root), localToModel: mesh.matrixWorld.toArray(),
      instanceMatrices: mesh instanceof THREE.InstancedMesh && mesh.instanceMatrix.array instanceof Float32Array ? mesh.instanceMatrix.array.subarray(0, mesh.count * 16) : undefined, faceRanges: new Uint32Array(0), color: tint ? [tint.r, tint.g, tint.b] : [1, 1, 1] };
  });
  const data: SurfaceDataset = { format: model.format, parts, warnings: model.warnings, sourceUnit: model.sourceUnit };
  if (model.format === "gltf") deferGeometry(data);
  return data;
}
