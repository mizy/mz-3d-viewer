import type { SurfaceDataset } from "./dataset";

/** Shared metadata for a scalar pressure field across the pieces of a dataset. */
export type PressureDescriptor = Readonly<{
  association: "point" | "cell";
  unit: string;
  range: readonly [number, number];
}>;

/** @entry Read presentation metadata without walking pressure values or creating a render resource. */
export function pressureDescriptor(dataset: SurfaceDataset): PressureDescriptor | undefined {
  return dataset.parts[0]?.pressure;
}
