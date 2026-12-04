import type { CadFaceSpan } from "../../data/arrays/cadFaces";
import type { Point3 } from "../../data/arrays/surface";

export type CheckMesh = {
  part: number;
  positions: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer> | null;
  faces: readonly (CadFaceSpan & { color: string })[];
};
export type AssemblyMesh = CheckMesh & { matrix: readonly number[] };
export type MeshHealth = {
  part: number; open: number; nonManifold: number; winding: number; degenerate: number; groups: number[][];
};
export type PartGap = {
  relation: "clear" | "contact" | "interference" | "surface";
  distance: number;
  /** Witness points in the two original part coordinate frames. */
  points: readonly [Point3, Point3];
};
export type GeometryCheckRequest =
  | { type: "scan"; meshes: CheckMesh[] }
  | { type: "gap"; meshes: readonly [AssemblyMesh, AssemblyMesh] };
export type GeometryCheckReply =
  | { type: "scan"; parts: MeshHealth[] }
  | { type: "gap"; result: PartGap }
  | { type: "error"; message: string };
