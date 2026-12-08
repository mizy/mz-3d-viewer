import type {
  PrintabilityIssue,
  PrintabilityMesh,
  PrintabilityMeshHealth,
  PrintabilityOrientationOption,
  PrintabilityParams,
  PrintabilitySeverity,
  PrintabilityThickness,
  PrintabilityVec3
} from "./types";
import { DEFAULT_PRINTER } from "./params";

export type IssueInput = Readonly<{
  mesh: PrintabilityMesh;
  health: PrintabilityMeshHealth;
  thickness: PrintabilityThickness;
  overhangAreaMm2: number;
  surfaceAreaMm2: number;
  volumeMm3: number;
  minFeatureMm: number;
  options: readonly PrintabilityOrientationOption[];
  recommended: PrintabilityOrientationOption;
  params: PrintabilityParams;
}>;

function formatVec(value: PrintabilityVec3 | null): string {
  return value === null ? "—" : `${value.x.toFixed(1)}, ${value.y.toFixed(1)}, ${value.z.toFixed(1)}`;
}

function overhangIssue(ratioPercent: number): PrintabilityIssue | null {
  if (ratioPercent > 20) {
    return {
      code: "overhang",
      severity: "red",
      title: "悬垂面积过大",
      detail: `当前 +Z 朝向中 ${ratioPercent.toFixed(1)}% 的表面积需要支撑。可旋转到推荐方向或调整支撑。`,
      value: ratioPercent,
      threshold: 20,
      unit: "%"
    };
  }
  if (ratioPercent > 8) {
    return {
      code: "overhang",
      severity: "yellow",
      title: "存在明显悬垂",
      detail: `当前 +Z 朝向中 ${ratioPercent.toFixed(1)}% 的表面积需要支撑，建议检查推荐摆放方向。`,
      value: ratioPercent,
      threshold: 8,
      unit: "%"
    };
  }
  return null;
}

function wallIssue(thickness: PrintabilityThickness, params: PrintabilityParams): PrintabilityIssue | null {
  const value = thickness.minThicknessMm;
  if (value === null) return null;
  const redThreshold = params.nozzleMm * 4;
  const yellowThreshold = params.nozzleMm * 6;
  if (value < redThreshold - 1e-9) {
    return {
      code: "wall-thickness",
      severity: "red",
      title: "最小壁厚低于 4 倍喷嘴直径",
      detail: `最薄处约 ${value.toFixed(2)}mm（< ${redThreshold.toFixed(2)}mm），位置 (${formatVec(thickness.position)})；少于 4 条挤出线，强度与成形稳定性都偏弱。`,
      value,
      threshold: redThreshold,
      unit: "mm"
    };
  }
  if (value < yellowThreshold - 1e-9) {
    return {
      code: "wall-thickness",
      severity: "yellow",
      title: "薄壁警告",
      detail: `最薄处约 ${value.toFixed(2)}mm（< ${yellowThreshold.toFixed(2)}mm），位置 (${formatVec(thickness.position)})。建议增加壁厚或缩小喷嘴。`,
      value,
      threshold: yellowThreshold,
      unit: "mm"
    };
  }
  return null;
}

/** @entry Turn measured values into graded, user-facing printability issues. */
export function buildIssues(input: IssueInput): readonly PrintabilityIssue[] {
  if (input.mesh.positions.length === 0 || input.volumeMm3 <= 1e-9) {
    return [{
      code: "empty",
      severity: "red",
      title: "模型为空或体积为零",
      detail: "没有可分析的三角面，或网格朝向不一致导致体积相互抵消。"
    }];
  }

  const issues: PrintabilityIssue[] = [];
  const { health, thickness, surfaceAreaMm2, params } = input;
  if (health.boundaryEdges > 0 || health.nonManifoldEdges > 0) {
    issues.push({
      code: "mesh-topology",
      severity: "red",
      title: "网格非封闭 / 非流形",
      detail: `边界边 ${health.boundaryEdges} 条，非流形边 ${health.nonManifoldEdges} 条。切片器可能修复，但体积、壁厚和悬垂结果会失真。`,
      value: health.boundaryEdges + health.nonManifoldEdges,
      threshold: 0,
      unit: "edges"
    });
  }

  const overhang = overhangIssue((input.overhangAreaMm2 / Math.max(1e-9, surfaceAreaMm2)) * 100);
  if (overhang !== null) issues.push(overhang);
  const wall = wallIssue(thickness, params);
  if (wall !== null) issues.push(wall);

  const featureThreshold = Math.max(1.2, params.nozzleMm * 3);
  if (input.minFeatureMm < featureThreshold - 1e-9) {
    issues.push({
      code: "thin-feature",
      severity: "yellow",
      title: "整体尺寸接近最小特征",
      detail: `包围盒最薄维度仅 ${input.minFeatureMm.toFixed(2)}mm，细杆/尖角在切片后可能消失。`,
      value: input.minFeatureMm,
      threshold: featureThreshold,
      unit: "mm"
    });
  }

  if (!input.options.some((option) => option.fitsBuildVolume)) {
    issues.push({
      code: "build-volume",
      severity: "red",
      title: "超出打印机构建体积",
      detail: `所有 6 个轴对齐方向都超过 ${DEFAULT_PRINTER.name} 的 ${DEFAULT_PRINTER.buildVolumeMm.x}×${DEFAULT_PRINTER.buildVolumeMm.y}×${DEFAULT_PRINTER.buildVolumeMm.z}mm。`
    });
  } else if (!input.recommended.fitsBuildVolume) {
    issues.push({
      code: "build-volume",
      severity: "yellow",
      title: "推荐方向放不下",
      detail: "推荐方向超出构建体积，但存在其它可放下的方向，请参考摆放对比表。"
    });
  }
  return issues;
}

export function gradeOf(issues: readonly PrintabilityIssue[]): PrintabilitySeverity {
  if (issues.some((issue) => issue.severity === "red")) return "red";
  if (issues.some((issue) => issue.severity === "yellow")) return "yellow";
  return "green";
}
