import type { CadFaceSpan } from "../../data";

/** Copies of local-space geometry. The worker owns the transferred buffers. */
export type EdgeRequest = Readonly<{
  positions: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer> | null;
  faces: readonly CadFaceSpan[];
}>;

export type EdgeGroups = Readonly<{
  /** Segment offsets of successive edges, including the final end offset. */
  starts: Uint32Array<ArrayBuffer>;
  groupBySegment: Uint32Array<ArrayBuffer>;
}>;

export type EdgeSegments = Readonly<{
  positions: Float32Array<ArrayBuffer>;
  groups: EdgeGroups | null;
  closedOutward: boolean;
}>;

export type EdgeResponse =
  | ({ ok: true } & EdgeSegments)
  | { ok: false; message: string };

/** The worker mutates a clone. All returned indices are private to drawing. */
export type IndexOrderRequest = { indices: Uint32Array; vertices: number };
export type MeshletRequest = { mode: "lod" | "cull"; normals?: Float32Array; weld?: boolean; positions: Float32Array; indices: Uint32Array | Uint16Array | null };
export type MeshletResponse =
  | { ok: true; mode: "direct"; indices: Uint32Array<ArrayBuffer> }
  | { ok: true; mode: "cull"; indices: Uint32Array<ArrayBuffer>; boxes: Float32Array<ArrayBuffer> }
  | { ok: true; mode: "lod"; indices: Uint32Array<ArrayBuffer>; coarseCount: number; error: number }
  | { ok: false; message: string };
export const meshletsPerDraw = 32;

/** Transfer private copies only. A worker can reuse its last immutable vertex table across adjacent pages. */
type PageVertices = { positions: Float32Array; normals?: Float32Array };
export type PageRequest = { target: number } & (
  | ({ mode: "page" } & PageVertices)
  | { mode: "indexed"; index: Uint16Array | Uint32Array; vertices?: PageVertices }
);
export type PageResponse =
  | { ok: true; indices: Uint32Array<ArrayBuffer>; coarse: number; medium: number; boxes: Float32Array<ArrayBuffer> }
  | { ok: false; message: string };
// Three LOD ranges, followed by a sphere and the coarse / medium errors.
export const pageSlots = 3 * meshletsPerDraw + 1;
