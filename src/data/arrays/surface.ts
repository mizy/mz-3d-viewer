import type { PressureDescriptor } from "../catalog/fields";

/** CPU source data. Part IDs are append-only offsets within a dataset, including during streaming. */
export type Bounds = readonly [number, number, number, number, number, number];
export type Point3 = readonly [number, number, number];
export type PressureField = PressureDescriptor & Readonly<{ values: Float64Array }>;

/** IDs identify occurrences among siblings. A repeated product can appear along several paths. */
export type AssemblyEntry = Readonly<{ id: number; name: string }>;

export type SurfacePart = Readonly<{
  name: string;
  assemblyPath?: readonly AssemblyEntry[];
  position: Float32Array;
  normal: Float32Array | null;
  index: Uint32Array | Uint16Array | null;
  faceRanges: Uint32Array;
  bounds: Bounds;
  color: [number, number, number];
  /** Optional linear vertex colors from CAD face styles or binary STL. */
  colors?: Float32Array;
  alpha?: number;
  /** Named ASCII STL solids within the same pickable surface, measured in vertices. */
  groups?: readonly { name: string; start: number; count: number }[];
  /** Optional column-major transforms for imported scene formats. Positions stay part-local. */
  localToModel?: readonly number[];
  instanceMatrices?: Float32Array;
  pressure?: PressureField;
}>;

/** Renderer optimization supplied by the decoder; members index the corresponding part array. */
export type CadBatchBuffers = Readonly<{
  position: Float32Array; normal: Float32Array; index: Uint16Array;
  bounds: Bounds; members: readonly number[];
}>;
