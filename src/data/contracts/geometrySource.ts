import type { Bounds } from "../arrays/surface";
import type { GeometryCluster } from "./geometryCluster";

/** Immutable, scene-space pages. Mesh indices and source runs are never rewritten. */
export type GeometryChunk =
  | Readonly<{ kind: "mesh"; cluster: GeometryCluster }>
  | Readonly<{ kind: "points"; bounds: Bounds; positions: Float32Array; colors?: Float32Array }>
  | Readonly<{ kind: "gaussian"; bounds: Bounds; kernels: Float32Array }>;

/** The producer owns I/O. The handle borrows each yielded page until disposal or failure. */
export type GeometrySource = GeometryChunk | ((signal: AbortSignal) => AsyncIterable<GeometryChunk>);
export type GeometryHandle = Readonly<{
  ready: Promise<void>;
  count: number;
  visible: boolean;
  setVisible(value: boolean): void;
  dispose(): void;
}>;

export type GeometryApi = Readonly<{
  add(source: GeometrySource): GeometryHandle;
  clear(): void;
}>;
