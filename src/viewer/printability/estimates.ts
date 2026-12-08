import type { PrintabilityEstimate, PrintabilityParams } from "./types";
import { DEFAULT_EFFECTIVE_FLOW_MM3_PER_S, PRINTABILITY_MATERIALS } from "./params";

export const ESTIMATE_CAVEAT =
  "打印时间为粗估：材料体积 ÷ 有效流量 + 层数开销，未计支撑、加减速、回抽与路径优化，仅供量级参考。";

/** @entry Estimate filament weight and print time from volume, shell area and layer count. */
export function estimatePrint(
  surfaceAreaMm2: number,
  volumeMm3: number,
  heightMm: number,
  params: PrintabilityParams
): PrintabilityEstimate {
  const material = PRINTABILITY_MATERIALS[params.material];
  const shellThicknessMm = Math.min(2, Math.max(params.nozzleMm * 2.5, params.layerHeightMm * 4, 0.8));
  const shellVolumeMm3 = Math.min(volumeMm3, surfaceAreaMm2 * shellThicknessMm);
  const interiorMm3 = Math.max(0, volumeMm3 - shellVolumeMm3);
  const materialVolumeMm3 = shellVolumeMm3 + interiorMm3 * params.infill;
  const layerCount = Math.max(1, Math.ceil(heightMm / params.layerHeightMm));
  const effectiveFlowMm3PerS =
    DEFAULT_EFFECTIVE_FLOW_MM3_PER_S * (params.layerHeightMm / 0.2) * (params.nozzleMm / 0.4);
  const printTimeMinutes = materialVolumeMm3 / effectiveFlowMm3PerS / 60 + layerCount * 0.03 + 1;

  return {
    material: params.material,
    densityGPerCm3: material.densityGPerCm3,
    infill: params.infill,
    shellThicknessMm,
    materialVolumeMm3,
    weightGrams: (materialVolumeMm3 / 1000) * material.densityGPerCm3,
    printTimeMinutes,
    layerCount,
    effectiveFlowMm3PerS,
    note: ESTIMATE_CAVEAT
  };
}
