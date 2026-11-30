import type { PressureCaption } from "./pressureCapture";
import { pressureDescriptor } from "../data/catalog/fields";
import type { SurfaceDataset } from "../data/catalog/dataset";
import type { Point3 } from "../data/arrays/surface";
import { PRESSURE_COLORS } from "../postprocessing/presentation/pressureScale";
import { probePressure } from "../postprocessing/fields/pressure";

/** @entry Present the data range and probe results for the active surface dataset. */
export function createPressureLegend(activeModel: () => { id: string; data: SurfaceDataset } | null) {
  const panel = document.getElementById("pressureLegend")!;
  const unit = document.getElementById("pressureUnit")!;
  const low = document.getElementById("pressureLow")!;
  const high = document.getElementById("pressureHigh")!;
  const ramp = document.getElementById("pressureRamp")!;
  const readout = document.getElementById("pressureValue")!;
  const toggle = document.getElementById("pressureProbe") as HTMLInputElement;
  const format = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 7 });
  ramp.style.background = `linear-gradient(to right in srgb-linear, ${PRESSURE_COLORS.join(", ")})`;
  let current: string | null = null;
  function sync(): void {
    const model = activeModel();
    const field = model && pressureDescriptor(model.data);
    panel.hidden = !field;
    if (current !== model?.id || panel.hidden) readout.textContent = "";
    current = model?.id ?? null;
    if (!field || panel.hidden) return;
    unit.textContent = `${field.unit} · ${field.association === "point" ? "节点" : "单元"}`;
    low.textContent = format.format(field.range[0]);
    high.textContent = format.format(field.range[1]);
    ramp.hidden = field.range[0] === field.range[1];
    high.hidden = ramp.hidden;
  }
  toggle.addEventListener("change", () => { readout.textContent = ""; });
  return {
    sync,
    caption(): PressureCaption | null {
      if (panel.hidden) return null;
      return { unit: unit.textContent, low: low.textContent, high: high.textContent, constant: ramp.hidden === true, reading: readout.textContent };
    },
    probing: () => !panel.hidden && toggle.checked,
    show(hit: { modelId: string; partIndex: number; triangleIndex: number | null; localPoint: Point3 | null } | null) {
      const model = activeModel();
      const part = model && hit?.modelId === model.id ? model.data.parts[hit.partIndex] : undefined;
      const value = part && hit?.triangleIndex != null && hit.localPoint
        ? probePressure(part, hit.triangleIndex, hit.localPoint) : null;
      readout.textContent = value === null ? "请点选当前模型的可见表面" : `${format.format(value)} ${part!.pressure!.unit}`;
    }
  };
}
