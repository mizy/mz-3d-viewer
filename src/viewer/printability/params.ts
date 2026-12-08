import type {
  PrintabilityMaterial,
  PrintabilityMaterialId,
  PrintabilityParams,
  PrintabilityVec3
} from "./types";

export const PRINTABILITY_VERSION = "1.0.0";

export const DEFAULT_PRINTABILITY_PARAMS: PrintabilityParams = {
  nozzleMm: 0.4,
  layerHeightMm: 0.2,
  material: "PLA",
  infill: 0.15,
  voxelSizeMm: 1,
  overhangAngleDeg: 45
};

export const PRINTABILITY_MATERIALS: Readonly<Record<PrintabilityMaterialId, PrintabilityMaterial>> = {
  PLA: { id: "PLA", label: "PLA", densityGPerCm3: 1.24 },
  PETG: { id: "PETG", label: "PETG", densityGPerCm3: 1.27 },
  ABS: { id: "ABS", label: "ABS", densityGPerCm3: 1.04 }
};

/** Bambu Lab P1S, the printer the original preflight tool targeted. */
export const DEFAULT_PRINTER = {
  name: "Bambu Lab P1S",
  buildVolumeMm: { x: 256, y: 256, z: 256 } satisfies PrintabilityVec3
};

/** Extrusion estimate used by both the weight and time numbers. */
export const DEFAULT_EFFECTIVE_FLOW_MM3_PER_S = 11;

function clampNumber(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function isPrintabilityMaterial(value: unknown): value is PrintabilityMaterialId {
  return value === "PLA" || value === "PETG" || value === "ABS";
}

/** @entry Validate user-entered parameters; every field is clamped into a printable range. */
export function normalizePrintabilityParams(input: Partial<PrintabilityParams> = {}): PrintabilityParams {
  return {
    nozzleMm: clampNumber(input.nozzleMm, 0.1, 2, DEFAULT_PRINTABILITY_PARAMS.nozzleMm),
    layerHeightMm: clampNumber(input.layerHeightMm, 0.05, 1.2, DEFAULT_PRINTABILITY_PARAMS.layerHeightMm),
    material: isPrintabilityMaterial(input.material) ? input.material : DEFAULT_PRINTABILITY_PARAMS.material,
    infill: clampNumber(input.infill, 0, 1, DEFAULT_PRINTABILITY_PARAMS.infill),
    voxelSizeMm: clampNumber(input.voxelSizeMm, 0.2, 5, DEFAULT_PRINTABILITY_PARAMS.voxelSizeMm),
    overhangAngleDeg: clampNumber(input.overhangAngleDeg, 1, 89, DEFAULT_PRINTABILITY_PARAMS.overhangAngleDeg)
  };
}
