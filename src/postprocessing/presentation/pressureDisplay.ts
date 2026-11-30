import type { SurfaceDataset } from "../../data/catalog/dataset";
import { prepareTriangleSurface } from "../derivedGeometry/triangleSurface";
import type { SurfacePart } from "../../data/arrays/surface";
import { pressureFraction } from "./pressureScale";

export type PressureSurface = { data: SurfaceDataset; display: PressureDisplay[] };

export type PressureDisplay = Readonly<{
  positions: Float32Array; indices: SurfacePart["index"]; normals: Float32Array; fractions: Float32Array;
}>;

/** Prepare the scalar presentation in the import worker. CPU probes keep the original topology and values. */
export function preparePressureDisplay(part: SurfacePart): PressureDisplay {
  const field = part.pressure;
  if (!field) throw new Error("缺少压力场");
  const cell = field.association === "cell";
  const surface = prepareTriangleSurface(part, cell);
  const fractions = new Float32Array(surface.positions.length / 3);
  for (let i = 0; i < fractions.length; i++) {
    fractions[i] = pressureFraction(field.values[cell ? Math.floor(i / 3) : i], field.range);
  }
  return { ...surface, fractions };
}
