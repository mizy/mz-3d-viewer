import { convertLength, type MeasurementUnit, type Stage } from "../viewer/stage";
import type { SurfaceHit } from "../renderer/geometry/surfaceHit";
import { measurePoints, scaleForPixels, type SurfaceAnchor } from "../interaction/inspection/measurement";
import { createInspectionHover } from "../interaction/picking/inspectionHover";
import { bindInspectionInput, type InspectionTool } from "../interaction/inspection/inspectionInput";
import { measureCadEdge, measureCadPlanes, pickCadPlane, type EdgeReading, type PlaneAnchor, type PlaneReading } from "../viewer/measurementTools";
import type { createPressureLegend } from "./pressureLegend";

/** @entry Wire canvas picking, measurement annotations and the orthographic scale. */
export function createInspection({ stage, canvas, readUnit, onSelect, pressure, section, suppressHover }: {
  stage: Stage; canvas: HTMLCanvasElement; readUnit: () => MeasurementUnit;
  onSelect: () => void; pressure: ReturnType<typeof createPressureLegend>;
  suppressHover: () => boolean;
  section: { armed(): boolean; place(hit: SurfaceHit | null): void };
}): { render: () => void; syncModel: () => void } {
  const panel = document.getElementById("measurePanel")!;
  const clearHover = createInspectionHover(stage, canvas, () => panel.hidden && !pressure.probing() && !section.armed() && !suppressHover());
  const button = document.getElementById("measureBtn") as HTMLButtonElement;
  const mode = document.getElementById("measureMode") as HTMLSelectElement;
  const snap = document.getElementById("measureSnap") as HTMLInputElement;
  const snapRow = document.getElementById("measureSnapRow")!;
  const reset = document.getElementById("measureReset") as HTMLButtonElement;
  const prompt = document.getElementById("measurePrompt")!;
  const value = document.getElementById("measureValue")!;
  const details = document.getElementById("measureDetails")!;
  const overlay = document.getElementById("measureOverlay")!;
  const markers = overlay.querySelectorAll("circle");
  const line = document.getElementById("measureLine")!;
  const scale = document.getElementById("scaleBar")!;
  const scaleLabel = scale.querySelector("span")!;
  const format = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 5 });
  const anchors: SurfaceAnchor[] = [];
  let modelId: string | null = null;
  let edge: EdgeReading | null = null;
  let firstPlane: PlaneAnchor | null = null;
  let planes: PlaneReading | null = null;
  let feedback = "";

  function clearReadings(): void {
    anchors.length = 0;
    edge = firstPlane = planes = null;
    feedback = "";
  }

  function measureMode(): "distance" | "angle" | "edge" | "planes" {
    return mode.value === "angle" || mode.value === "edge" || mode.value === "planes" ? mode.value : "distance";
  }

  function showMeasurement(open: boolean): void {
    cancelPending();
    if (open) clearHover();
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (!open) clearReadings();
    render();
  }

  function lengthLabel(length: number): string {
    if (stage.active?.sourceUnit.mmPerUnit == null) return `${format.format(length)}（文件单位未知）`;
    const unit = readUnit();
    return `${format.format(convertLength(length, unit))} ${unit}`;
  }

  function updateScale(): void {
    const unitsPerPixel = stage.orthographicUnitsPerPixel;
    const unit = readUnit();
    const bar = unitsPerPixel === null || stage.active?.sourceUnit.mmPerUnit == null
      ? null
      : scaleForPixels(convertLength(unitsPerPixel, unit), 105);
    scale.toggleAttribute("hidden", bar === null);
    if (bar === null) return;
    const width = `${bar.pixels}px`;
    const label = `${format.format(bar.length)} ${unit}`;
    if (scaleLabel.style.width !== width) scaleLabel.style.width = width;
    if (scaleLabel.textContent !== label) scaleLabel.textContent = label;
  }

  function promptFor(mode: ReturnType<typeof measureMode>): string {
    if (feedback) return feedback;
    if (mode === "edge") return stage.style === "edges" ? "点击 CAD 边线" : "打开边线显示后，点击 CAD 边线";
    if (mode === "planes") return firstPlane ? "选择第二个平面" : "点击第一个 CAD 平面";
    if (mode === "angle" && anchors.length === 2) return "选择第三个点";
    if (anchors.length) return "选择第二个点";
    return mode === "angle" ? "点击模型上的三个点，中间点为顶点" : "点击模型上的两个点";
  }

  function readout(projected: ReturnType<Stage["locateAnchor"]>[]): { text: string; detail?: string } {
    if (edge?.circle) {
      const { radius, span } = edge.circle;
      const length = span * radius;
      return { text: `⌀ ${lengthLabel(radius * 2)}`,
        detail: `R ${lengthLabel(radius)} · ${span > 2 * Math.PI - 1e-4 ? "周长" : "弧长"} ${lengthLabel(length)} · 网格拟合` };
    }
    if (edge) return { text: `边长 ${lengthLabel(edge.length)}`, detail: "按当前网格边线计算" };
    if (planes?.value.kind === "normalDistance") {
      return { text: `法向距 ${lengthLabel(planes.value.length)}`, detail: "两面的支撑平面" };
    }
    if (planes?.value.kind === "planeAngle") {
      return { text: `平面夹角 ${format.format(planes.value.degrees)}°` };
    }
    const world = projected.flatMap(point => point ? [point.world] : []);
    const measurement = measurePoints(measureMode() === "angle" ? "angle" : "distance", world);
    if (measurement?.kind === "distance") {
      const delta = measurement.delta.map((component, index) =>
        `Δ${"XYZ"[index]} ${lengthLabel(Math.abs(component) < 1e-6 ? 0 : component)}`);
      return { text: lengthLabel(measurement.length), detail: stage.active?.sourceUnit.mmPerUnit == null ? undefined : delta.join(" · ") };
    }
    if (measurement?.kind === "angle") {
      return { text: measurement.degrees === null ? "角度未定义" : `${format.format(measurement.degrees)}°` };
    }
    return { text: "" };
  }

  function render(): void {
    updateScale();
    const mode = measureMode();
    snapRow.hidden = mode === "edge" || mode === "planes";
    const markersInView = panel.hidden ? [] : edge?.markers ?? planes?.markers ?? (firstPlane ? [firstPlane.marker] : anchors);
    const projected = markersInView.map(anchor => stage.locateAnchor(anchor));
    const { text, detail } = panel.hidden ? { text: "", detail: "" } : readout(projected);
    if (value.textContent !== text) value.textContent = text;
    if (details.textContent !== (detail ?? "")) details.textContent = detail ?? "";
    details.hidden = !detail;
    const hint = text ? "清除后可以重新测量" : promptFor(mode);
    if (prompt.textContent !== hint) prompt.textContent = hint;
    reset.disabled = markersInView.length === 0;
    overlay.toggleAttribute("hidden", markersInView.length === 0 || projected.some(point => !point?.ndc));
    if (overlay.hasAttribute("hidden")) return;
    const points = projected.map(point => point?.ndc);
    overlay.toggleAttribute("hidden", points.some(point => !point));
    if (overlay.hasAttribute("hidden")) return;
    const positions = points.map(point => [(point![0] + 1) * canvas.clientWidth / 2, (1 - point![1]) * canvas.clientHeight / 2]);
    line.setAttribute("points", positions.map((point) => point.join(",")).join(" "));
    markers.forEach((marker, index) => {
      const position = positions[index];
      marker.style.display = position ? "" : "none";
      if (position) {
        marker.setAttribute("cx", String(position[0]));
        marker.setAttribute("cy", String(position[1]));
      }
    });
  }

  function clearMeasurement(): void {
    cancelPending();
    clearReadings();
    render();
  }

  button.addEventListener("click", () => showMeasurement(panel.hasAttribute("hidden")));
  document.getElementById("measureClose")!.addEventListener("click", () => showMeasurement(false));
  for (const id of ["entitiesBtn", "sidebarToggle", "explodeBtn", "materialBtn"]) {
    document.getElementById(id)!.addEventListener("click", () => {
      if (!panel.hidden) showMeasurement(false);
    });
  }
  reset.addEventListener("click", clearMeasurement);
  mode.addEventListener("change", clearMeasurement);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) showMeasurement(false);
  });

  function tool(): InspectionTool {
    if (section.armed()) return "section";
    if (!panel.hidden) return measureMode();
    return pressure.probing() ? "pressure" : "select";
  }
  const cancelPending = bindInspectionInput<SurfaceHit>(canvas, {
    activeId: () => stage.active?.id ?? null, tool, snap: () => snap.checked,
    canPick: () => {
      if (section.armed() || panel.hidden) return true;
      const current = measureMode();
      if (current === "edge") return !edge;
      if (current === "planes") return !planes;
      return anchors.length < (current === "distance" ? 2 : 3);
    },
    pick: (x, y, options) => stage.pick(x, y, options),
    accept: acceptHit
  });

  function acceptHit(intent: InspectionTool, hit: SurfaceHit | null, extend: boolean): void {
    if (intent === "section") {
      section.place(hit);
      onSelect();
      return;
    }
    if (intent === "pressure") {
      pressure.show(hit && { modelId: hit.modelId, partIndex: hit.partIndex,
        triangleIndex: hit.triangleIndex, localPoint: hit.localPoint?.toArray() ?? null });
      return;
    }
    if (intent === "select") {
      stage.selectHit(hit, extend);
      onSelect();
      return;
    }
    acceptMeasurement(intent, hit);
  }

  function acceptMeasurement(intent: "distance" | "angle" | "edge" | "planes", hit: SurfaceHit | null): void {
    feedback = "";
    if (!hit || hit.modelId !== stage.active?.id) {
      feedback = "请在当前模型上选取";
    } else if (intent === "edge") {
      edge = measureCadEdge(hit);
      if (!edge) feedback = "请选择可见的 CAD 边线";
    } else if (intent === "planes") {
      const picked = pickCadPlane(hit);
      if (!picked) feedback = "请选择平面 CAD 面";
      else if (firstPlane) {
        if (firstPlane.hit.mesh === hit.mesh && firstPlane.hit.face?.start === hit.face?.start) {
          feedback = "请选择另一个平面";
        } else planes = measureCadPlanes(firstPlane, picked);
      } else firstPlane = picked;
    } else if (hit.localPoint) {
      anchors.push({ modelId: hit.modelId, partIndex: hit.partIndex, localPoint: hit.localPoint.toArray() });
    } else feedback = "请在当前模型的可见表面取点";
    render();
  }

  canvas.addEventListener("dblclick", () => {
    const selected = stage.active?.selectedPart;
    if (tool() === "select" && selected != null) stage.fitToPart(selected);
  });
  function syncModel(): void {
    const active = stage.active;
    button.disabled = active === null;
    for (const option of mode.options) {
      if (option.value === "edge" || option.value === "planes") option.disabled = !active?.hasCadEdges;
    }
    if (!active?.hasCadEdges && (mode.value === "edge" || mode.value === "planes")) mode.value = "distance";
    if (active === null && !panel.hidden) showMeasurement(false);
    if ((active?.id ?? null) !== modelId) {
      cancelPending();
      modelId = active?.id ?? null;
      clearReadings();
    }
    render();
  }

  return { render, syncModel };
}
