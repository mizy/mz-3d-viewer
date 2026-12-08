import type {
  PrintabilityBounds,
  PrintabilityInput,
  PrintabilityMesh,
  PrintabilityOptions,
  PrintabilityOrientationOption,
  PrintabilityReport,
  PrintabilitySource
} from "./types";
import { checkMeshHealth, computeTriangleGeometry, triangleCountOf } from "./geometry";
import { DEFAULT_PRINTER, normalizePrintabilityParams, PRINTABILITY_VERSION } from "./params";
import { estimatePrintabilityThickness } from "./voxel";
import { analyzeOrientations, ORIENTATION_DIRECTIONS, overhangForDirection } from "./orientation";
import { estimatePrint } from "./estimates";
import { buildIssues, gradeOf } from "./issues";

const DEFAULT_SOURCE: PrintabilitySource = {
  name: "model",
  format: "unknown",
  objectCount: 1,
  mmPerUnit: null
};

/** Validate the mesh at the public boundary; analysis code can then trust the arrays. */
function validateMesh(input: PrintabilityMesh): PrintabilityMesh {
  if (!(input.positions instanceof Float32Array) || input.positions.length % 3 !== 0) {
    throw new TypeError("printability mesh positions must be an XYZ Float32Array");
  }
  const index = input.index ?? null;
  if (index === null) return { positions: input.positions, index: null };
  if (!(index instanceof Uint32Array) || index.length % 3 !== 0) {
    throw new TypeError("printability mesh index must be a triangle Uint32Array");
  }
  const vertexCount = input.positions.length / 3;
  for (let i = 0; i < index.length; i++) {
    if (index[i] >= vertexCount) throw new RangeError(`printability mesh index ${index[i]} is out of range`);
  }
  return { positions: input.positions, index };
}

function minFeatureThreshold(nozzleMm: number): number {
  return Math.max(1.2, nozzleMm * 3);
}

function sortedMinimum(size: PrintabilityBounds["size"]): number {
  return [size.x, size.y, size.z].sort((a, b) => a - b)[0] ?? 0;
}

function buildSuggestions(
  report: Omit<PrintabilityReport, "suggestions" | "grade" | "issues">,
  recommended: PrintabilityOrientationOption,
  defaultOption: PrintabilityOrientationOption,
  issues: PrintabilityReport["issues"]
): string[] {
  const suggestions: string[] = [];
  if (recommended.id !== "up" && recommended.score + 1e-9 < defaultOption.score) {
    suggestions.push(
      `按推荐方向 ${recommended.label} 摆放：悬垂占比 ${(recommended.overhangRatio * 100).toFixed(1)}%，` +
      `高度 ${recommended.heightMm.toFixed(1)}mm，综合评分 ${recommended.score.toFixed(1)}（默认 +Z 为 ${defaultOption.score.toFixed(1)}）。`
    );
  }
  if (report.thickness.atResolutionFloor) {
    const finer = Math.max(0.2, report.thickness.effectiveVoxelSizeMm / 2);
    suggestions.push(`当前体素已接近最薄壁厚，建议把体素调到 ≤${finer.toFixed(2)}mm 复测。`);
  }
  if (report.source.format === "3mf" && report.source.objectCount > 1) {
    suggestions.push(`3MF 含 ${report.source.objectCount} 个对象，当前按合并后的整体网格分析；多对象单独摆放/支撑判断未拆分。`);
  }
  if (issues.some((issue) => issue.code === "mesh-topology")) {
    suggestions.push("先在切片器里做一次网格修复，再复测壁厚与悬垂，开放边会让这两项偏乐观。");
  }
  if (report.units.mmPerUnit === null) {
    suggestions.push("源文件没有声明单位，本报告把文件坐标按毫米处理；若实际不是毫米，请先在场景设置里指定源单位。");
  }
  return suggestions;
}

/**
 * @entry Analyze a merged mesh for FDM printability. Pure and synchronous: the web app runs it
 * in a worker and cancels by terminating that worker; library callers own the call and buffers.
 */
export function analyzePrintability(input: PrintabilityInput, options: PrintabilityOptions = {}): PrintabilityReport {
  const mesh = validateMesh(input.mesh);
  const triangleCount = triangleCountOf(mesh);
  if (triangleCount === 0) throw new RangeError("printability mesh has no triangles");
  const params = normalizePrintabilityParams(input.params);
  const source: PrintabilitySource = {
    name: input.source?.name ?? DEFAULT_SOURCE.name,
    format: input.source?.format ?? DEFAULT_SOURCE.format,
    objectCount: Math.max(1, Math.floor(input.source?.objectCount ?? DEFAULT_SOURCE.objectCount)),
    mmPerUnit: input.source?.mmPerUnit ?? null
  };

  options.onProgress?.({ phase: "geometry", ratio: null, label: "计算体积、表面积与悬垂…" });
  const geometry = computeTriangleGeometry(mesh);
  const health = checkMeshHealth(mesh, geometry.degenerateTriangles);
  const currentOverhang = overhangForDirection(mesh, geometry, ORIENTATION_DIRECTIONS[0].up, params.overhangAngleDeg);
  const orientation = analyzeOrientations(mesh, geometry, params);

  const thickness = estimatePrintabilityThickness(mesh, geometry.bounds, params.voxelSizeMm,
    (phase) => options.onProgress?.({ phase: phase.phase, ratio: phase.ratio, label: phase.label }));

  const volumeMm3 = Math.abs(geometry.signedVolume);
  const surfaceAreaMm2 = geometry.surfaceArea;
  const minFeatureMm = sortedMinimum(geometry.bounds.size);
  const estimate = estimatePrint(surfaceAreaMm2, volumeMm3, geometry.bounds.size.z, params);
  const recommended = orientation.options.find((option) => option.recommended) ?? orientation.options[0];
  const issues = buildIssues({
    mesh,
    health,
    thickness,
    overhangAreaMm2: currentOverhang.overhangAreaMm2,
    surfaceAreaMm2,
    volumeMm3,
    minFeatureMm,
    options: orientation.options,
    recommended,
    params
  });

  const base = {
    tool: "mz-3d-viewer-printability",
    version: PRINTABILITY_VERSION,
    generatedAt: new Date().toISOString(),
    source: { ...source, triangleCount },
    params,
    printer: DEFAULT_PRINTER,
    bounds: geometry.bounds,
    volumeMm3,
    surfaceAreaMm2,
    overhang: {
      thresholdDeg: params.overhangAngleDeg,
      overhangAreaMm2: currentOverhang.overhangAreaMm2,
      overhangRatio: surfaceAreaMm2 > 0 ? currentOverhang.overhangAreaMm2 / surfaceAreaMm2 : 0,
      bedContactAreaMm2: currentOverhang.bedContactAreaMm2
    },
    thickness,
    minFeature: {
      minDimensionMm: minFeatureMm,
      thresholdMm: minFeatureThreshold(params.nozzleMm),
      tooThin: minFeatureMm < minFeatureThreshold(params.nozzleMm) - 1e-9
    },
    meshHealth: health,
    estimate,
    orientation,
    units: {
      mmPerUnit: source.mmPerUnit,
      note: source.mmPerUnit === null ? "源文件未声明单位，按毫米分析" : "几何已换算为毫米"
    }
  } satisfies Omit<PrintabilityReport, "issues" | "suggestions" | "grade">;

  return {
    ...base,
    issues,
    suggestions: buildSuggestions(base, recommended, orientation.options[0], issues),
    grade: gradeOf(issues)
  };
}
