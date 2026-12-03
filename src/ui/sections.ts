import type { SurfaceHit } from "../renderer/geometry/surfaceHit";
import type { SectionMode } from "../data/catalog/inspectionView";
import type { SectionAxis, Stage } from "../viewer/stage";

type SectionControls = { armed(): boolean; cancelPick(): void; place(hit: SurfaceHit | null): void; sync(): void; render(): void; updateStatus(): void };

/** @entry Bind axis and face-oriented section controls to the stage's clipping state. */
export function createSections(stage: Stage, canvas: HTMLCanvasElement, showSettings: (open: boolean) => void,
  beforePicking: () => void): SectionControls {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id)! as T;
  const master = get<HTMLInputElement>("sectionToggle");
  const details = get<HTMLDetailsElement>("sectionDetails");
  const mode = get<HTMLSelectElement>("sectionMode");
  const status = get("sectionBuildStatus");
  const arm = get<HTMLButtonElement>("sectionFromFaceBtn");
  const axisRow = get("axisSectionControls");
  const faceRow = get("faceSectionControls");
  const offset = get<HTMLInputElement>("faceSectionOffset");
  const flip = get<HTMLButtonElement>("faceSectionFlip");
  const clear = get<HTMLButtonElement>("faceSectionClear");
  const notice = get("sectionPickNotice");
  const message = get("sectionPickMessage");
  const axes = (["x", "y", "z"] satisfies SectionAxis[]).map(axis => {
    const suffix = axis.toUpperCase();
    return { axis, enabled: get<HTMLInputElement>(`section${suffix}`),
      offset: get<HTMLInputElement>(`sectionOffset${axis === "x" ? "" : suffix}`), flip: get<HTMLButtonElement>(`sectionFlip${suffix}`) };
  });
  let picking = false;
  let model: string | undefined;

  function setPicking(value: boolean): void {
    picking = value;
    canvas.classList.toggle("section-pick", value);
    notice.hidden = !value;
    if (value) message.textContent = "点选 CAD 面";
  }

  function refreshControls(): void {
    const face = stage.faceSection;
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

  function apply(): void {
    const face = stage.faceSection;
    if (face) stage.setFaceSection({ ...face, enabled: master.checked });
    stage.setSections(master.checked && !face ? axes.flatMap(({ axis, enabled, offset, flip }) =>
      enabled.checked ? [{ axis, ratio: offset.valueAsNumber / 100, reversed: flip.getAttribute("aria-pressed") === "true" }] : []) : []);
    refreshControls();
  }

  function sync(): void {
    const face = stage.faceSection;
    const cuts = stage.sections;
    master.checked = face?.enabled ?? cuts.length > 0;
    mode.value = stage.sectionMode;
    for (const axis of axes) {
      const cut = cuts.find(c => c.axis === axis.axis);
      axis.enabled.checked = cut !== undefined || (cuts.length === 0 && axis.axis === "x");
      axis.offset.value = String((cut?.ratio ?? 0.5) * 100);
      axis.flip.setAttribute("aria-pressed", String(cut?.reversed ?? false));
    }
    refreshControls();
  }

  arm.onclick = () => { beforePicking(); setPicking(true); showSettings(false); canvas.focus({ preventScroll: true }); };
  get("sectionPickCancel").onclick = () => setPicking(false);
  window.addEventListener("keydown", event => { if (event.key === "Escape") setPicking(false); });
  master.addEventListener("change", apply);
  mode.onchange = () => stage.setSectionMode(mode.value as SectionMode);
  for (const axis of axes) {
    axis.enabled.addEventListener("change", apply);
    axis.offset.addEventListener("input", apply);
    axis.flip.onclick = () => {
      axis.flip.setAttribute("aria-pressed", String(axis.flip.getAttribute("aria-pressed") !== "true"));
      apply();
    };
  }
  offset.addEventListener("input", () => {
    const face = stage.faceSection;
    if (face) stage.setFaceSection({ ...face, offset: offset.valueAsNumber / 100 });
  });
  flip.onclick = () => {
    const face = stage.faceSection;
    if (face) stage.setFaceSection({ ...face, reversed: !face.reversed });
    refreshControls();
  };
  clear.onclick = () => { stage.setFaceSection(null); apply(); };

  return {
    armed: () => picking,
    cancelPick: () => setPicking(false),
    place(hit) {
      if (!stage.placeFaceSection(hit)) { message.textContent = "请选择可见的 CAD 面"; return; }
      stage.setSections([]);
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
    },
    render() {
      if (model !== stage.active?.id) {
        model = stage.active?.id;
        setPicking(false);
        sync();
      } else refreshControls();
    }
  };
}
