import type { PrintabilityBounds, PrintabilityMesh, PrintabilityOrientationId, PrintabilityOrientationOption, PrintabilityParams, PrintabilityVec3 } from "./types";
import { DEFAULT_PRINTER } from "./params";
import type { TriangleGeometry } from "./geometry";

type DirectionSpec = Readonly<{
  id: PrintabilityOrientationId;
  label: string;
  up: PrintabilityVec3;
  axis: "x" | "y" | "z";
}>;

export const ORIENTATION_DIRECTIONS: readonly DirectionSpec[] = [
  { id: "up", label: "+Z（默认）", up: { x: 0, y: 0, z: 1 }, axis: "z" },
  { id: "down", label: "−Z（翻转）", up: { x: 0, y: 0, z: -1 }, axis: "z" },
  { id: "x+", label: "+X", up: { x: 1, y: 0, z: 0 }, axis: "x" },
  { id: "x-", label: "−X", up: { x: -1, y: 0, z: 0 }, axis: "x" },
  { id: "y+", label: "+Y", up: { x: 0, y: 1, z: 0 }, axis: "y" },
  { id: "y-", label: "−Y", up: { x: 0, y: -1, z: 0 }, axis: "y" }
];

function vertexOffset(mesh: PrintabilityMesh, triangle: number, corner: 0 | 1 | 2): number {
  const slot = triangle * 3 + corner;
  const index = mesh.index;
  return (index !== undefined && index !== null ? index[slot] : slot) * 3;
}

function projectedMinimum(up: PrintabilityVec3, bounds: PrintabilityBounds): number {
  const xs = [bounds.min.x, bounds.max.x];
  const ys = [bounds.min.y, bounds.max.y];
  const zs = [bounds.min.z, bounds.max.z];
  let minimum = Infinity;
  for (const x of xs) for (const y of ys) for (const z of zs) minimum = Math.min(minimum, x * up.x + y * up.y + z * up.z);
  return minimum;
}

/** @entry Area below the overhang threshold for one print direction, split into bed contact. */
export function overhangForDirection(
  mesh: PrintabilityMesh,
  geometry: TriangleGeometry,
  up: PrintabilityVec3,
  thresholdDeg: number
): Readonly<{ overhangAreaMm2: number; bedContactAreaMm2: number }> {
  const positions = mesh.positions;
  const threshold = Math.cos((thresholdDeg * Math.PI) / 180);
  const floor = projectedMinimum(up, geometry.bounds) + 0.05;
  let overhangAreaMm2 = 0;
  let bedContactAreaMm2 = 0;

  for (let t = 0; t < geometry.triangleCount; t++) {
    const facing = geometry.normals[t * 3] * up.x + geometry.normals[t * 3 + 1] * up.y + geometry.normals[t * 3 + 2] * up.z;
    if (facing >= -threshold) continue;
    const a = vertexOffset(mesh, t, 0);
    const b = vertexOffset(mesh, t, 1);
    const c = vertexOffset(mesh, t, 2);
    const h0 = positions[a] * up.x + positions[a + 1] * up.y + positions[a + 2] * up.z;
    const h1 = positions[b] * up.x + positions[b + 1] * up.y + positions[b + 2] * up.z;
    const h2 = positions[c] * up.x + positions[c + 1] * up.y + positions[c + 2] * up.z;
    if (Math.min(h0, h1, h2) <= floor) bedContactAreaMm2 += geometry.areas[t];
    else overhangAreaMm2 += geometry.areas[t];
  }
  return { overhangAreaMm2, bedContactAreaMm2 };
}

function footprint(size: PrintabilityVec3, axis: "x" | "y" | "z"): readonly [number, number] {
  if (axis === "x") return [size.y, size.z];
  if (axis === "y") return [size.x, size.z];
  return [size.x, size.y];
}

function fitsPrinter(footprintMm: readonly [number, number], heightMm: number): boolean {
  const build = DEFAULT_PRINTER.buildVolumeMm;
  return heightMm <= build.z + 1e-6 && footprintMm[0] <= build.x + 1e-6 && footprintMm[1] <= build.y + 1e-6;
}

/** @entry Score all six axis-aligned print directions. Lower score means less support. */
export function analyzeOrientations(
  mesh: PrintabilityMesh,
  geometry: TriangleGeometry,
  params: PrintabilityParams
): PrintabilityReportOrientation {
  const size = geometry.bounds.size;
  const maxDimension = Math.max(size.x, size.y, size.z, 1e-9);
  const options: PrintabilityOrientationOption[] = ORIENTATION_DIRECTIONS.map((direction) => {
    const overhang = overhangForDirection(mesh, geometry, direction.up, params.overhangAngleDeg);
    const overhangRatio = geometry.surfaceArea > 0 ? overhang.overhangAreaMm2 / geometry.surfaceArea : 0;
    const heightMm = size[direction.axis];
    const footprintMm = footprint(size, direction.axis);
    return {
      id: direction.id,
      label: direction.label,
      up: direction.up,
      overhangAreaMm2: overhang.overhangAreaMm2,
      overhangRatio,
      heightMm,
      footprintMm,
      fitsBuildVolume: fitsPrinter(footprintMm, heightMm),
      score: overhangRatio * 85 + (heightMm / maxDimension) * 15,
      recommended: false
    } satisfies PrintabilityOrientationOption;
  });

  let bestIndex = 0;
  for (let i = 1; i < options.length; i++) if (options[i].score < options[bestIndex].score - 1e-9) bestIndex = i;
  const ranked = options.map((option, index) => (index === bestIndex ? { ...option, recommended: true } : option));
  const best = ranked[bestIndex];
  return {
    recommended: best.id,
    recommendationLabel: best.label,
    options: ranked,
    caveat: "仅比较 6 个轴对齐摆放；未模拟支撑接触、桥接和实际切片路径。评分 = 悬垂占比×85 + 相对高度×15，越低越好。"
  };
}

export type PrintabilityReportOrientation = Readonly<{
  recommended: PrintabilityOrientationId;
  recommendationLabel: string;
  options: readonly PrintabilityOrientationOption[];
  caveat: string;
}>;
