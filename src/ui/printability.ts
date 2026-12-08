import type { Stage } from "../viewer/stage";
import {
  DEFAULT_PRINTABILITY_PARAMS,
  PRINTABILITY_MATERIALS,
  normalizePrintabilityParams,
  type PrintabilityMaterialId,
  type PrintabilityParams,
  type PrintabilityProgress,
  type PrintabilityReport,
  type PrintabilitySeverity,
  type PrintabilityWorkerRequest
} from "../viewer/printability";
import { extractPrintabilityMesh } from "./printabilityMesh";
import { startPrintabilityWorker, type PrintabilityRun } from "./printabilityWorker";

type ToastKind = "info" | "warn" | "error";
type Notify = (text: string, kind?: ToastKind, durationMs?: number) => void;

export type PrintabilityController = Readonly<{
  /** Re-enable/disable the toolbar entry and drop a report that belonged to another model. */
  refresh: () => void;
  /** Last completed report for the active model, exposed to the browser acceptance hooks. */
  report: () => PrintabilityReport | null;
  /** Run the same path the panel's button takes, including extraction and the worker. */
  run: () => Promise<PrintabilityReport | null>;
}>;

const GRADE_LABEL: Record<PrintabilitySeverity, string> = {
  red: "🔴 需要处理",
  yellow: "🟡 建议检查",
  green: "🟢 可以打印"
};

const SEVERITY_LABEL: Record<PrintabilitySeverity, string> = { red: "红色", yellow: "黄色", green: "绿色" };
const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`缺少必需的界面元素 #${id}`);
  return node as T;
}

function readParams(): PrintabilityParams {
  return normalizePrintabilityParams({
    nozzleMm: el<HTMLInputElement>("printNozzle").valueAsNumber,
    layerHeightMm: el<HTMLInputElement>("printLayer").valueAsNumber,
    material: el<HTMLSelectElement>("printMaterial").value as PrintabilityMaterialId,
    infill: el<HTMLInputElement>("printInfill").valueAsNumber / 100,
    voxelSizeMm: el<HTMLInputElement>("printVoxel").valueAsNumber,
    overhangAngleDeg: el<HTMLInputElement>("printOverhang").valueAsNumber
  });
}

function fillParams(params: PrintabilityParams): void {
  el<HTMLInputElement>("printNozzle").value = String(params.nozzleMm);
  el<HTMLInputElement>("printLayer").value = String(params.layerHeightMm);
  el<HTMLSelectElement>("printMaterial").value = params.material;
  el<HTMLInputElement>("printInfill").value = String(Math.round(params.infill * 100));
  el<HTMLOutputElement>("printInfillValue").value = `${Math.round(params.infill * 100)}%`;
  el<HTMLInputElement>("printVoxel").value = String(params.voxelSizeMm);
  el<HTMLInputElement>("printOverhang").value = String(params.overhangAngleDeg);
}

function formatVec(x: number, y: number, z: number): string {
  return `${numberFormat.format(x)} × ${numberFormat.format(y)} × ${numberFormat.format(z)} mm`;
}

function addMetric(term: string, value: string): void {
  const dt = document.createElement("dt");
  dt.textContent = term;
  const dd = document.createElement("dd");
  dd.textContent = value;
  dd.title = value;
  el<HTMLDListElement>("printabilityMetrics").append(dt, dd);
}

function renderMetrics(report: PrintabilityReport): void {
  const metrics = el<HTMLDListElement>("printabilityMetrics");
  metrics.replaceChildren();
  const size = report.bounds.size;
  const wall = report.thickness.minThicknessMm;
  addMetric("体积", `${numberFormat.format(report.volumeMm3 / 1000)} cm³`);
  addMetric("表面积", `${numberFormat.format(report.surfaceAreaMm2 / 100)} cm²`);
  addMetric("悬垂占比（+Z）", `${(report.overhang.overhangRatio * 100).toFixed(1)}%`);
  addMetric("最小壁厚", wall === null ? "未测出" : `${wall.toFixed(2)} mm`);
  addMetric("最薄位置", report.thickness.position === null ? "—"
    : `${report.thickness.position.x.toFixed(1)}, ${report.thickness.position.y.toFixed(1)}, ${report.thickness.position.z.toFixed(1)} mm`);
  addMetric("包围盒", formatVec(size.x, size.y, size.z));
  addMetric("估算重量", `${report.estimate.weightGrams.toFixed(2)} g`);
  addMetric("估算时间", `${report.estimate.printTimeMinutes.toFixed(1)} min / ${report.estimate.layerCount} 层`);
  addMetric("网格", report.meshHealth.isClosed && report.meshHealth.isManifold ? "封闭流形" : "开放 / 非流形");
}

function renderIssues(report: PrintabilityReport): void {
  const list = el<HTMLUListElement>("printabilityIssues");
  list.replaceChildren();
  if (report.issues.length === 0) {
    const item = document.createElement("li");
    item.className = "print-issue green";
    item.dataset["severity"] = "green";
    item.textContent = "未发现明显问题；仍建议在切片器里确认支撑与首层。";
    list.append(item);
    return;
  }
  for (const issue of report.issues) {
    const item = document.createElement("li");
    item.className = `print-issue ${issue.severity}`;
    item.dataset["severity"] = issue.severity;
    item.dataset["code"] = issue.code;
    const title = document.createElement("strong");
    title.textContent = `${SEVERITY_LABEL[issue.severity]} · ${issue.title}`;
    const detail = document.createElement("span");
    detail.textContent = issue.detail;
    item.append(title, detail);
    list.append(item);
  }
}

function renderOrientations(report: PrintabilityReport): void {
  const body = el<HTMLTableSectionElement>("printabilityOrientations");
  body.replaceChildren();
  for (const option of report.orientation.options) {
    const row = document.createElement("tr");
    if (option.recommended) row.className = "recommended";
    const values = [
      `${option.label}${option.recommended ? " ★" : ""}`,
      `${(option.overhangRatio * 100).toFixed(1)}%`,
      `${option.heightMm.toFixed(1)} mm`,
      option.score.toFixed(1),
      option.fitsBuildVolume ? "✓" : "—"
    ];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  }
}

function renderSourceNote(report: PrintabilityReport): void {
  const note = el<HTMLParagraphElement>("printabilitySourceNote");
  const parts = [
    `${report.source.name} · ${report.source.format.toUpperCase()} · ${report.source.triangleCount.toLocaleString()} 面`,
    report.source.objectCount > 1 ? `${report.source.objectCount} 个对象按合并网格分析` : "单网格分析",
    report.units.note
  ];
  note.textContent = parts.join(" · ");
}

function renderReport(report: PrintabilityReport): void {
  el<HTMLElement>("printabilityResults").hidden = false;
  const grade = el<HTMLElement>("printabilityGrade");
  grade.textContent = GRADE_LABEL[report.grade];
  grade.className = `print-grade ${report.grade}`;
  grade.dataset["grade"] = report.grade;
  renderSourceNote(report);
  renderMetrics(report);
  renderIssues(report);
  renderOrientations(report);
  el<HTMLParagraphElement>("printabilitySuggestions").textContent = report.suggestions.join(" ");
  el<HTMLButtonElement>("printabilityExport").disabled = false;
}

export function exportPrintabilityReport(report: PrintabilityReport): void {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${report.source.name.replace(/\.[^.]+$/, "")}-printability.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** @entry Wire the printability panel, the toolbar entry and the voxel worker. */
export function createPrintability(stage: Stage, notify: Notify): PrintabilityController {
  const panel = el<HTMLElement>("printabilityPanel");
  const button = el<HTMLButtonElement>("printabilityBtn");
  const runButton = el<HTMLButtonElement>("printabilityRun");
  const cancelButton = el<HTMLButtonElement>("printabilityCancel");
  const progressWrap = el<HTMLElement>("printabilityProgress");
  const progressBar = el<HTMLElement>("printabilityProgressBar");
  const progressLabel = el<HTMLElement>("printabilityProgressLabel");
  const results = el<HTMLElement>("printabilityResults");
  const exportButton = el<HTMLButtonElement>("printabilityExport");
  let lastReport: PrintabilityReport | null = null;
  let lastModelId: string | null = null;
  let activeRun: PrintabilityRun | null = null;
  let cancelled = false;

  for (const [id, label] of Object.entries(PRINTABILITY_MATERIALS)) {
    el<HTMLSelectElement>("printMaterial").append(new Option(`${label.label} · ${label.densityGPerCm3} g/cm³`, id));
  }
  fillParams(DEFAULT_PRINTABILITY_PARAMS);

  function setProgress(progress: PrintabilityProgress | null): void {
    progressWrap.hidden = progress === null;
    if (progress === null) return;
    progressLabel.textContent = progress.label;
    const indeterminate = progress.ratio === null;
    progressBar.classList.toggle("is-indeterminate", indeterminate);
    progressBar.style.width = indeterminate ? "" : `${Math.round(progress.ratio * 100)}%`;
  }

  function setBusy(busy: boolean): void {
    runButton.disabled = busy;
    button.setAttribute("aria-busy", String(busy));
    cancelButton.hidden = !busy;
  }

  function openPanel(open: boolean): void {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) button.classList.add("active");
    else button.classList.remove("active");
  }

  function cancel(): void {
    cancelled = true;
    activeRun?.cancel();
    activeRun = null;
    setProgress(null);
    setBusy(false);
    notify("已取消打印检查", "warn", 2500);
  }

  function refresh(): void {
    const active = stage.active;
    button.disabled = active === null;
    if (active === null) {
      openPanel(false);
      results.hidden = true;
      return;
    }
    if (active.id !== lastModelId) {
      lastModelId = active.id;
      lastReport = null;
      results.hidden = true;
      exportButton.disabled = true;
      if (activeRun !== null) {
        cancelled = true;
        activeRun.cancel();
        activeRun = null;
        setBusy(false);
        setProgress(null);
      }
    }
  }

  async function run(): Promise<PrintabilityReport | null> {
    const active = stage.active;
    if (active === null || activeRun !== null) return null;
    const modelId = active.id;
    cancelled = false;
    setBusy(true);
    setProgress({ phase: "geometry", ratio: null, label: "合并模型网格…" });
    try {
      const extracted = extractPrintabilityMesh(active);
      if (extracted.mesh.positions.length === 0) throw new Error("当前模型没有可分析的三角面");
      const request: PrintabilityWorkerRequest = {
        positions: extracted.mesh.positions as Float32Array<ArrayBuffer>,
        index: null,
        params: readParams(),
        source: {
          name: active.name,
          format: active.format,
          objectCount: extracted.objectCount,
          mmPerUnit: active.sourceUnit.mmPerUnit
        }
      };
      const run = startPrintabilityWorker(request, setProgress);
      activeRun = run;
      const report = await run.promise;
      if (report === null || stage.active?.id !== modelId) return null;
      lastReport = report;
      renderReport(report);
      return report;
    } catch (error) {
      if (!cancelled) notify(`打印检查失败：${error instanceof Error ? error.message : String(error)}`, "error", 9000);
      return null;
    } finally {
      activeRun = null;
      setBusy(false);
      setProgress(null);
    }
  }

  button.addEventListener("click", () => {
    const open = panel.hasAttribute("hidden");
    openPanel(open);
    runButton.disabled = false;
    el<HTMLInputElement>("printNozzle").focus();
  });
  el<HTMLButtonElement>("printabilityClose").addEventListener("click", () => openPanel(false));
  runButton.addEventListener("click", () => void run());
  cancelButton.addEventListener("click", cancel);
  exportButton.addEventListener("click", () => { if (lastReport !== null) exportPrintabilityReport(lastReport); });
  el<HTMLInputElement>("printInfill").addEventListener("input", () => {
    el<HTMLOutputElement>("printInfillValue").value = `${el<HTMLInputElement>("printInfill").value}%`;
  });
  return { refresh, report: () => lastReport, run };
}
