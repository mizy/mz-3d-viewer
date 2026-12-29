import type { GeometryCluster } from "../contracts/geometryCluster";
import type { MeasurementUnit } from "./units";
import type { SurfacePart } from "../arrays/surface";

export type ModelFormat = "stl" | "obj" | "gltf" | "3mf" | "step" | "iges" | "brep" | "vtp";
export type SourceUnit = { label: string; mmPerUnit: number | null; manualUnit?: MeasurementUnit };

export type SurfaceDataset = {
  format: ModelFormat;
  sourceUnit: SourceUnit;
  parts: readonly SurfacePart[];
  /** Parallel to parts. Ordered borrowed views, replaced atomically on a Prism update. */
  clusters?: readonly (readonly GeometryCluster[])[];
  warnings: string[];
};

/** Count source vertices and triangles independently of indexed or expanded GPU display buffers. */
export function surfaceCounts(dataset: SurfaceDataset): { vertices: number; triangles: number } {
  let vertices = 0;
  let triangles = 0;
  for (const part of dataset.parts) {
    const points = part.position.length / 3;
    vertices += points;
    triangles += (part.index?.length ?? points) / 3;
  }
  return { vertices, triangles };
}

/** STL presents a single unindexed surface. ASCII solid names and binary facet colors survive SDK rendering. */
export type StlDataset = Omit<SurfaceDataset, "parts" | "format"> & {
  format: "stl";
  parts: readonly [SurfacePart & { normal: Float32Array }];
};
