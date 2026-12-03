import type { Point3 } from "../../data/arrays/surface";

export type SurfaceAnchor = { modelId: string; partIndex: number; localPoint: Point3 };

type MeasurementMode = "distance" | "angle";
type Measurement =
  | { kind: "distance"; length: number; delta: Point3 }
  | { kind: "angle"; degrees: number | null };

/** @entry Calculate a measurement from world-space points without modifying them. */
export function measurePoints(mode: MeasurementMode, points: readonly Point3[]): Measurement | null {
  const [a, b, c] = points;
  if (!a || !b) return null;
  const ab: Point3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const length = Math.hypot(...ab);
  if (mode === "distance") return { kind: "distance", length, delta: [-ab[0], -ab[1], -ab[2]] };
  if (!c) return null;
  const cb: Point3 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  const denominator = length * Math.hypot(...cb);
  const cosine = (ab[0] * cb[0] + ab[1] * cb[1] + ab[2] * cb[2]) / denominator;
  const degrees = denominator === 0 ? null : Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
  return { kind: "angle", degrees };
}

/** @entry Pick a scale length in the caller's display units. */
export function scaleForPixels(unitsPerPixel: number, maxPixels: number): { length: number; pixels: number } | null {
  const max = unitsPerPixel * maxPixels;
  if (!Number.isFinite(max) || max <= 0) return null;
  const order = 10 ** Math.floor(Math.log10(max));
  const length = (max >= order * 5 ? 5 : max >= order * 2 ? 2 : 1) * order;
  return { length, pixels: length / unitsPerPixel };
}
