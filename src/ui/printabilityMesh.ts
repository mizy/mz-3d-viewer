import * as THREE from "three/webgpu";
import type { ModelHandle } from "../viewer/stage";
import type { PrintabilityMesh } from "../viewer/printability";

export type ExtractedPrintabilityMesh = Readonly<{
  mesh: PrintabilityMesh;
  objectCount: number;
}>;

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh === true) meshes.push(node as THREE.Mesh);
  });
  return meshes;
}

function triangleCountOfGeometry(mesh: THREE.Mesh): number {
  const geometry = mesh.geometry as THREE.BufferGeometry;
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position");
  if (position === undefined) return 0;
  const indexed = index === null ? Math.floor(position.count / 3) : Math.floor(index.count / 3);
  const instanced = mesh as THREE.InstancedMesh;
  return indexed * (instanced.isInstancedMesh === true ? instanced.count : 1);
}

function assembledMatrix(mesh: THREE.Mesh, originals: ReadonlyMap<THREE.Mesh, THREE.Matrix4>): THREE.Matrix4 {
  const local = originals.get(mesh) ?? mesh.matrix;
  const parent = mesh.parent === null ? new THREE.Matrix4() : mesh.parent.matrixWorld;
  return new THREE.Matrix4().multiplyMatrices(parent, local);
}

function writeGeometryTriangles(
  mesh: THREE.Mesh,
  matrix: THREE.Matrix4,
  positions: Float32Array<ArrayBuffer>,
  offset: number
): number {
  const geometry = mesh.geometry as THREE.BufferGeometry;
  const position = geometry.getAttribute("position");
  if (position === undefined) return offset;
  const index = geometry.getIndex();
  const triangleCount = index === null ? Math.floor(position.count / 3) : Math.floor(index.count / 3);
  const elements = matrix.elements;
  let write = offset;

  for (let t = 0; t < triangleCount; t++) {
    for (let corner = 0; corner < 3; corner++) {
      const vertex = index === null ? t * 3 + corner : index.getX(t * 3 + corner);
      const x = position.getX(vertex);
      const y = position.getY(vertex);
      const z = position.getZ(vertex);
      positions[write++] = elements[0] * x + elements[4] * y + elements[8] * z + elements[12];
      positions[write++] = elements[1] * x + elements[5] * y + elements[9] * z + elements[13];
      positions[write++] = elements[2] * x + elements[6] * y + elements[10] * z + elements[14];
    }
  }
  return write;
}

function writeMeshTriangles(
  mesh: THREE.Mesh,
  matrix: THREE.Matrix4,
  positions: Float32Array<ArrayBuffer>,
  offset: number
): number {
  const instanced = mesh as THREE.InstancedMesh;
  if (instanced.isInstancedMesh !== true) return writeGeometryTriangles(mesh, matrix, positions, offset);
  let write = offset;
  const instance = new THREE.Matrix4();
  for (let i = 0; i < instanced.count; i++) {
    instanced.getMatrixAt(i, instance);
    const world = new THREE.Matrix4().multiplyMatrices(matrix, instance);
    write = writeGeometryTriangles(mesh, world, positions, write);
  }
  return write;
}

/**
 * @entry Merge every mesh under the active model into one world-space triangle soup.
 * Explode offsets are ignored so the analysis reflects the assembled dimensions.
 */
export function extractPrintabilityMesh(handle: ModelHandle): ExtractedPrintabilityMesh {
  handle.root.updateWorldMatrix(true, true);
  const meshes = collectMeshes(handle.root);
  const originals = new Map<THREE.Mesh, THREE.Matrix4>();
  for (const part of handle.parts) originals.set(part.mesh, part.matrix);
  const triangleCount = meshes.reduce((sum, mesh) => sum + triangleCountOfGeometry(mesh), 0);
  const positions = new Float32Array(triangleCount * 9);
  let offset = 0;
  for (const mesh of meshes) {
    offset = writeMeshTriangles(mesh, assembledMatrix(mesh, originals), positions, offset);
  }
  return { mesh: { positions, index: null }, objectCount: meshes.length };
}
