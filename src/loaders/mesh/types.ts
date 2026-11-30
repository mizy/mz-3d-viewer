import type { Object3D } from "three/webgpu";
import type { ModelFormat, SourceUnit, SurfaceDataset } from "../../data/catalog/dataset";
export type { ModelFormat } from "../../data/catalog/dataset";
export type { LoadProgress, ProgressReporter } from "../files/progress";

/** Render adapter result kept compatible with existing SDK scene consumers. */
export type ParsedModel = {
  format: ModelFormat;
  sourceUnit: SourceUnit;
  root: Object3D;
  warnings: string[];
  data?: SurfaceDataset;
};
