import { sliderGesture } from "./history";
import type { SurfaceHit } from "../renderer";
import { type SectionMode, convertLength, type MeasurementUnit } from "../data";
import type { SectionAxis, Stage } from "../viewer";

type SectionControls = { armed(): boolean; cancelPick(): void; place(hit: SurfaceHit | null): void; sync(): void; render(): void; updateStatus(): void };
type Options = { stage: Stage; canvas: HTMLCanvasElement; showSettings(open: boolean): void; beforePicking(): void; readUnit(): MeasurementUnit };

/** @entry Bind axis and face-oriented section controls to the stage's clipping state. */
export function createSections({ stage, canvas, showSettings, beforePicking, readUnit }: Options): SectionControls {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id)! as T;
  const master = get<HTMLInputElement>("sectionToggle");
  const details = get<HTMLDetailsElement>("sectionDetails");
  const mode = get<HTMLSelectElement>("sectionMode");
  const status = get("sectionBuildStatus");
  const measurements = get("sectionMeasurements");
  const unitLabel = get("sectionUnit");
  const arm = get<HTMLButtonElement>("sectionFromFaceBtn");
  const axisRow = get("axisSectionControls");
  const faceRow = get("faceSectionControls");
  const offset = get<HTMLInputElement>("faceSectionOffset");
  const distance = get<HTMLInputElement>("faceSectionDistance");
  const flip = get<HTMLButtonElement>("faceSectionFlip");
  const clear = get<HTMLButtonElement>("faceSectionClear");
  const notice = get("sectionPickNotice");
  const message = get("sectionPickMessage");
  const axes = (["x", "y", "z"] satisfies SectionAxis[]).map(axis => {
    const suffix = axis.toUpperCase();
    return { axis, enabled: get<HTMLInputElement>(`section${suffix}`),
      offset: get<HTMLInputElement>(`sectionOffset${axis === "x" ? "" : suffix}`),
      distance: get<HTMLInputElement>(`sectionDistance${suffix}`), flip: get<HTMLButtonElement>(`sectionFlip${suffix}`) };
  });
  let picking = false;
  let model: string | undefined;
  const number = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 6 });

  function setPicking(value: boolean): void {
    picking = value;
    canvas.classList.toggle("section-pick", value);
    notice.hidden = !value;
    if (value) message.textContent = "点选 CAD 面";
  }

  function refreshControls(): void {
    const face = stage.section.face;
    arm.disabled = !stage.active?.hasCadEdges || stage.active.loading;
    mode.disabled = !master.checked || !stage.active;
    faceRow.hidden = !face;
    axisRow.hidden = !!face;
    offset.disabled = flip.disabled = !master.checked || !face;
    if (face) {
      offset.value = String(face.offset * 100);
      flip.setAttribute("aria-pressed", String(face.reversed));
    }
    for (const axis of axes) {
      axis.enabled.disabled = !master.checked || !!face;
      axis.offset.disabled = axis.flip.disabled = axis.enabled.disabled || !axis.enabled.checked;
    }
  }

  function displayedScale(): number {
    return stage.active?.sourceUnit.mmPerUnit == null ? 1 : convertLength(1, readUnit());
  }

  function syncDistances(): void {
    const unit = stage.active?.sourceUnit.mmPerUnit == null ? "文件坐标" : readUnit();
    if (unitLabel.textContent !== unit) unitLabel.textContent = unit;
    function update(axis: SectionAxis | "face", slider: HTMLInputElement, input: HTMLInputElement): void {
      const travel = displayedScale() * stage.section.travel(axis);
      input.disabled = slider.disabled || travel <= 0;
      if (document.activeElement === input) return;
      const value = String(Number((slider.valueAsNumber * travel / 100).toPrecision(9)));
      if (input.value !== value) input.value = value;
    }
    for (const axis of axes) update(axis.axis, axis.offset, axis.distance);
    update("face", offset, distance);
  }

  function bindDistance(axis: SectionAxis | "face", slider: HTMLInputElement, input: HTMLInputElement): void {
    input.onchange = () => {
      const travel = displayedScale() * stage.section.travel(axis);
      if (travel <= 0 || !Number.isFinite(input.valueAsNumber)) { input.blur(); syncDistances(); return; }
      slider.value = String(100 * input.valueAsNumber / travel);
      slider.dispatchEvent(new Event("input"));
      input.blur();
      syncDistances();
    };
  }

  function apply(): void {
    const face = stage.section.face;
    if (face) stage.section.setFace({ ...face, enabled: master.checked });
    stage.section.set(master.checked && !face ? axes.flatMap(({ axis, enabled, offset, flip }) =>
      enabled.checked ? [{ axis, ratio: offset.valueAsNumber / 100, reversed: flip.getAttribute("aria-pressed") === "true" }] : []) : []);
    refreshControls();
  }

  function sync(): void {
    const face = stage.section.face;
    const cuts = stage.section.cuts;
    master.checked = face?.enabled ?? cuts.length > 0;
    mode.value = stage.section.mode;
    for (const axis of axes) {
      const cut = cuts.find(c => c.axis === axis.axis);
      axis.enabled.checked = cut !== undefined || (cuts.length === 0 && axis.axis === "x");
      axis.offset.value = String((cut?.ratio ?? 0.5) * 100);
      axis.flip.setAttribute("aria-pressed", String(cut?.reversed ?? false));
    }
    refreshControls();
    syncDistances();
  }

  arm.onclick = () => { beforePicking(); setPicking(true); showSettings(false); canvas.focus({ preventScroll: true }); };
  get("sectionPickCancel").onclick = () => setPicking(false);
  window.addEventListener("keydown", event => { if (event.key === "Escape") setPicking(false); });
  const edit = () => stage.commands.section(apply);
  master.addEventListener("change", edit);
  mode.onchange = () => stage.commands.section(() => stage.section.setMode(mode.value as SectionMode));
  for (const axis of axes) {
    const gesture = sliderGesture(axis.offset);
    axis.enabled.addEventListener("change", edit);
    axis.offset.addEventListener("input", () => stage.commands.section(apply, gesture()));
    bindDistance(axis.axis, axis.offset, axis.distance);
    axis.flip.onclick = () => {
      axis.flip.setAttribute("aria-pressed", String(axis.flip.getAttribute("aria-pressed") !== "true"));
      edit();
    };
  }
  const faceGesture = sliderGesture(offset);
  offset.addEventListener("input", () => {
    const face = stage.section.face;
    if (face) stage.commands.section(() => stage.section.setFace({ ...face, offset: offset.valueAsNumber / 100 }), faceGesture());
  });
  bindDistance("face", offset, distance);
  flip.onclick = () => {
    const face = stage.section.face;
    if (face) stage.commands.section(() => stage.section.setFace({ ...face, reversed: !face.reversed }));
    refreshControls();
  };
  clear.onclick = () => stage.commands.section(() => { stage.section.setFace(null); apply(); });

  return {
    armed: () => picking,
    cancelPick: () => setPicking(false),
    place(hit) {
      const placed = stage.section.place(hit);
      if (!placed) { message.textContent = "请选择可见的 CAD 面"; return; }
      setPicking(false);
      sync();
      showSettings(true);
      details.open = true;
      offset.focus({ preventScroll: true });
    },
    sync,
    updateStatus() {
      const state = stage.sectionStatus;
      const text = state === "pending" ? "正在计算截面…" : state === "failed" ? "截面生成失败，可切换显示后重试。" : "";
      status.hidden = !text;
      if (status.textContent !== text) status.textContent = text;
      if (details.open) syncDistances();
      const result = stage.sectionMeasurements;
      const unit = stage.active?.sourceUnit.mmPerUnit == null ? "坐标单位" : readUnit();
      const scale = displayedScale();
      const values = [];
      if (result?.area) values.push(`填充面积 ${number.format(result.area * scale ** 2)} ${unit}²`);
      if (result?.contourLength) values.push(`轮廓长度 ${number.format(result.contourLength * scale)} ${unit}`);
      const reading = values.join(" · ");
      measurements.hidden = !reading;
      if (measurements.textContent !== reading) measurements.textContent = reading;
    },
    render() {
      if (model !== stage.active?.id) {
        model = stage.active?.id;
        setPicking(false);
      }
      // External API edits and undo can change any axis while the active model stays the same.
      sync();
    }
  };
}
