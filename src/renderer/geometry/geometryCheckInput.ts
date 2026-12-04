import * as THREE from "three/webgpu";
import type { SurfacePart } from "../../data/arrays/surface";
import { cadFaceSpans } from "./cadFaces";
import { copyMeshArrays } from "./meshSnapshot";
import type { ExplodePart } from "./explode";
import type { AssemblyMesh, CheckMesh } from "./geometryCheckProtocol";

export function checkablePart({ mesh }: ExplodePart): boolean {
  return mesh.geometry.hasAttribute("position") &&
    !(mesh instanceof THREE.InstancedMesh) && !(mesh instanceof THREE.SkinnedMesh) &&
    !mesh.geometry.morphAttributes.position?.length;
}

export function inspectPart(part: number, { mesh }: ExplodePart, source: SurfacePart | undefined): CheckMesh {
  const colors = source?.colors;
  const indices = mesh.geometry.index;
  const faces = (cadFaceSpans(mesh.geometry) ?? []).map(face => {
    const first = (indices?.getX(face.start) ?? face.start) * 3;
    const color = colors ? `${colors[first]},${colors[first + 1]},${colors[first + 2]}` : "";
    return { ...face, color };
  });
  return { part, ...copyMeshArrays(mesh), faces };
}

/** @entry Snapshot the original assembled pose, including model units and inherited transforms. */
export function inspectAssembledPart(index: number, part: ExplodePart): AssemblyMesh {
  const { mesh } = part;
  mesh.parent?.updateWorldMatrix(true, false);
  const matrix = mesh.parent ? new THREE.Matrix4().multiplyMatrices(mesh.parent.matrixWorld, part.matrix) : part.matrix;
  return { ...inspectPart(index, part, undefined), matrix: matrix.toArray() };
}
