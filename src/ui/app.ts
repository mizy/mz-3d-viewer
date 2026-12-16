import { readPreference, storePreference, describeWarmState, type CadEngineWarmState } from "../pwa";
import {
  type Stage,
  type DisplayStyle,
  type MeasurementUnit,
  type ControllerKind,
  type Projection,
  createDemo,
  DEFAULT_EDGE_WIDTH
} from "../viewer";
import { CONTROLLER_LABEL, isControllerKind } from "../interaction";
import type { MaterialPreset } from "../renderer";
import { ACCEPTED_EXTENSIONS, CAD_QUALITY_PRESETS, type CadQuality } from "../loaders/cpu";
import { describeError } from "../loaders";
import { capturePressureFrame } from "./pressureCapture";
import { registerModelTools } from "./modelTools";
import { createEntities } from "./entities";
import { createPressureLegend } from "./pressureLegend";
import pressureDemo from "../../samples/pressure/plate.vtp?raw";
import { createInspection } from "./inspection";
import { createPrintability } from "./printability";
import { createContextMenu } from "./contextMenu";
import { bindDisplayMenu } from "./displayMenu";
import { createNavCube } from "./navCube";
import { bindScenePresentation } from "./scenePresentation";
import { createRegionSelection } from "./regionSelection";
import { createSections } from "./sections";
import { createGeometryChecks } from "./geometryChecks";
import { createCameraBookmarks } from "./cameraBookmarks";
import { bindHistory, sliderGesture } from "./history";
import { el } from "./element";
import { bindGraphicsSettings } from "./graphicsSettings";
import { createFileOpening } from "./fileOpening";
import { createModelPanel } from "./modelPanel";
import type { ViewerTestHooks } from "./testHooks";

type ToastKind = "info" | "warn" | "error";

const UNIT_LABEL: Record<MeasurementUnit, string> = { mm: "mm", cm: "cm", m: "m", in: "in" };
export type AppHandle = {
  /** Called by the PWA layer as the OpenCascade engine download progresses. */
  setCadEngineState: (state: CadEngineWarmState) => void;
  openFiles: (files: File[]) => Promise<void>;
  reportFileOpenError: (error: unknown) => void;
};

export function createApp(stage: Stage): AppHandle {
  const canvas = el<HTMLCanvasElement>("view");
  const backendBadge = el<HTMLSpanElement>("backendBadge");
  const openBtn = el<HTMLButtonElement>("openBtn");
  const shotBtn = el<HTMLButtonElement>("shotBtn");
  const fullscreenBtn = el<HTMLButtonElement>("fullscreenBtn");
  const sidebarToggle = el<HTMLButtonElement>("sidebarToggle");
  const sidebar = el<HTMLDialogElement>("settingsPanel");
  const explodeRange = el<HTMLInputElement>("explodeRange");
  const explodePanel = el<HTMLElement>("explodePanel");
  const explodeBtn = el<HTMLButtonElement>("explodeBtn");
  const explodeStatus = el<HTMLElement>("explodeStatus");
  const pickMode = el<HTMLSelectElement>("pickMode");
  pickMode.value = stage.selection.mode;
  pickMode.addEventListener("change", () => {
    stage.selection.setMode(pickMode.value === "body" ? "body" : "face");
    schedulePanelRefresh();
  });
  const syncDisplayMenu = bindDisplayMenu(el<HTMLButtonElement>("displayBtn"), el<HTMLElement>("displayMenu"),
    style => { if (style !== stage.style) void applyStyle(style); });
  const materialBtn = el<HTMLButtonElement>("materialBtn");
  const materialPanel = el<HTMLElement>("materialPanel");
  const materialTarget = el<HTMLParagraphElement>("materialTarget");
  const materialOptions = materialPanel.querySelectorAll<HTMLButtonElement>("[data-material]");
  const fileInput = el<HTMLInputElement>("fileInput");
  const dropHint = el<HTMLDivElement>("dropHint");
  const dragOverlay = el<HTMLDivElement>("dragOverlay");
  const progressWrap = el<HTMLDivElement>("progressWrap");
  const progressLabel = el<HTMLDivElement>("progressLabel");
  const progressBar = el<HTMLDivElement>("progressBar");
  const cancelBtn = el<HTMLButtonElement>("cancelBtn");
  const modelList = el<HTMLUListElement>("modelList");
  const statsBox = el<HTMLDListElement>("statsBox");
  const statStatus = el<HTMLElement>("statStatus");
  const buildStamp = el<HTMLDivElement>("buildStamp");
  const cadEngineStateEl = el<HTMLDivElement>("cadEngineState");
  const toastEl = el<HTMLDivElement>("toast");
  const gridToggle = el<HTMLInputElement>("gridToggle");
  const sectionToggle = el<HTMLInputElement>("sectionToggle");
  const fitAllBtn = el<HTMLButtonElement>("fitAllBtn");
  const unitSelect = el<HTMLSelectElement>("unitSelect");
  const sourceUnitSelect = el<HTMLSelectElement>("sourceUnitSelect");
  const edgeWidthRange = el<HTMLInputElement>("edgeWidthRange");
  const edgeWidthValue = el<HTMLOutputElement>("edgeWidthValue");
  const cadQualitySelect = el<HTMLSelectElement>("cadQualitySelect");
  const controllerSelect = el<HTMLSelectElement>("controllerSelect");
  const projectionPerspective = el<HTMLInputElement>("projectionPerspective");
  const projectionOrthographic = el<HTMLInputElement>("projectionOrthographic");
  function syncCameraControls(): void {
    controllerSelect.value = stage.controllerKind;
    syncProjectionControls();
  }
  let unit: MeasurementUnit = "mm";
  const sections = createSections({ stage, canvas, showSettings: setSidebarOpen,
    beforePicking: () => region.cancel(), readUnit: () => unit });
  const geometryChecks = createGeometryChecks(stage, () => unit);
  const bookmarks = createCameraBookmarks(stage, () => {
    syncCameraControls();
    sections.sync();
    renderModelList();
    renderStats();
  });
  fileInput.accept = ACCEPTED_EXTENSIONS.join(",");
  const printability = createPrintability(stage, toast);

  const pressure = createPressureLegend(() => {
    const model = stage.active;
    const data = stage.activeData;
    return model?.root.visible && model.appearance.preset === "original" && data ? { id: model.id, data } : null;
  });
  async function capture(): Promise<string> {
    const frame = await stage.captureNextFrame();
    const caption = pressure.caption();
    return caption ? capturePressureFrame(frame, caption, canvas.clientWidth) : frame;
  }
  void registerModelTools(stage);
  const region = createRegionSelection(stage, canvas, sections.cancelPick);
  const inspection = createInspection({ stage, canvas, pressure, section: sections, suppressHover: region.active, readUnit: () => unit });
  stage.on("render", () => explodeStatus.toggleAttribute("hidden", !stage.explodePlanning));
  stage.on("render", inspection.render);
  stage.on("render", sections.updateStatus);
  stage.on("render", geometryChecks.renderReading);
  const renderGraphicsStats = bindGraphicsSettings(stage, sidebar);
  stage.on("render", renderGraphicsStats);

  const contextMenu = createContextMenu(stage, canvas, {
    activateModel: id => stage.models.activate(id),
    fitAll: () => stage.view.fitScene(),
    selectPart: index => stage.parts.select(index),
    startRegion: region.start,
    fitPart: (index) => stage.parts.fit(index),
    hidePart: (index) => stage.parts.hide(index),
    isolatePart: (index) => stage.parts.isolate(index),
    hideSelection: () => stage.parts.hideSelected(),
    isolateSelection: () => stage.parts.isolateSelected(),
    ghostSelection: () => stage.parts.ghostSelected(),
    hideModel: (modelId) => stage.models.setVisible(modelId, false),
    showAll: () => stage.parts.showAll(),
    resetView: () => {
      stage.view.goTo("iso", false);
      stage.view.fitScene();
    },
    setStyle: (style) => { void applyStyle(style); }
  });
  const renderEntities = createEntities(stage, contextMenu.present, region.start);
  let cadQuality: CadQuality = "standard";
  let styleRequest = 0;
  let toastTimer: number | null = null;
  let cadEngineState: CadEngineWarmState = { status: "idle", cachedBytes: 0, totalBytes: 0, detail: "" };

  const build = document.querySelector<HTMLMetaElement>('meta[name="x-build"]')?.content ?? "dev";
  buildStamp.textContent = `build ${build}`;
  backendBadge.textContent = "WebGPU"; backendBadge.classList.add("badge-ok");

  // ------------------------------------------------------------------ toasts & progress

  function toast(text: string, kind: ToastKind = "info", durationMs = 4000): void {
    toastEl.textContent = text;
    toastEl.className = kind === "info" ? "toast" : `toast ${kind}`;
    toastEl.hidden = false;
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, durationMs);
  }

  function showProgress(label: string, ratio: number | null, cancellable = true): void {
    progressWrap.hidden = false;
    progressLabel.textContent = label;
    cancelBtn.hidden = !cancellable;
    // A null ratio means the work is alive but refuses to be measured (OCCT tessellation runs
    // as one blocking wasm call). Sweep the bar instead of parking a fake percentage on it.
    const indeterminate = ratio === null;
    progressBar.classList.toggle("is-indeterminate", indeterminate);
    progressBar.style.width = indeterminate ? "" : `${Math.round(ratio * 100)}%`;
  }

  function hideProgress(): void {
    progressWrap.hidden = true;
    progressBar.classList.remove("is-indeterminate");
    progressBar.style.width = "0%";
  }

  function setCadEngineState(state: CadEngineWarmState): void {
    cadEngineState = state;
    cadEngineStateEl.textContent = describeWarmState(state);
    cadEngineStateEl.className = state.status === "ready" ? "mono ok" : state.status === "failed" ? "mono warn" : "mono";
  }

  function setStatus(text: string): void {
    statStatus.textContent = text;
  }

  // ------------------------------------------------------------------ model list & stats

  const opening = createFileOpening({
    stage, toast, setStatus, showProgress, hideProgress,
    quality: () => cadQuality,
    streaming: value => progressWrap.classList.toggle("streaming", value),
    syncCamera: syncCameraControls,
    bindFile: bookmarks.bindFile,
    opened: () => setSidebarOpen(false),
    onEdgeProgress: reportEdgeProgress
  });
  const { openFiles } = opening;
  const panel = createModelPanel({
    stage, modelList, statsBox, sourceUnitSelect, shotBtn, setStatus,
    cancel: opening.cancel
  });

  /** Stage events can arrive in bursts; one microtask keeps the panels on the latest state. */
  let panelRefreshQueued = false;
  function schedulePanelRefresh(): void {
    if (panelRefreshQueued) return;
    panelRefreshQueued = true;
    queueMicrotask(() => {
      panelRefreshQueued = false;
      renderModelList();
      renderStats();
    });
  }

  stage.on("modelsChanged", schedulePanelRefresh);
  stage.on("activeModelChanged", schedulePanelRefresh);
  stage.on("selectionChanged", () => { renderEntities(); geometryChecks.render(); });
  stage.on("visibilityChanged", schedulePanelRefresh);
  stage.on("materialChanged", () => {
    renderMaterialControls();
    renderEntities();
  });
  stage.on("sectionsChanged", sections.render);
  bindHistory(stage, () => { sections.sync(); syncCameraControls(); });

  function renderModelList(): void {
    region.sync();
    bookmarks.render();
    sections.render();
    geometryChecks.render();
    renderEntities();
    dropHint.hidden = stage.modelList.length > 0;
    const active = stage.active;
    el<HTMLElement>("activeName").textContent = active?.name ?? "";
    el<HTMLElement>("modelCaption").hidden = active === null;
    el<HTMLElement>("navigation").hidden = active === null;
    explodeBtn.disabled = active === null;
    const canExplode = active !== null && !active.loading && active.parts.length > 1;
    explodeRange.disabled = !canExplode;
    el<HTMLElement>("explodeHint").hidden = active === null || canExplode;
    el<HTMLButtonElement>("assembleBtn").disabled = !canExplode;
    el<HTMLButtonElement>("separateBtn").disabled = !canExplode;
    explodeBtn.title = explodeBtn.disabled ? "爆炸视图需要至少两个独立网格部件" : "分离模型部件";
    if (explodeBtn.disabled) explodePanel.hidePopover();
    explodeRange.value = String(Math.round((active?.explodeTarget ?? 0) * 100));
    el<HTMLOutputElement>("explodeValue").value = `${explodeRange.value}%`;
    el<HTMLElement>("partCount").textContent = `${active?.parts.length ?? 0} 部件`;
    explodeBtn.classList.toggle("active", (active?.explodeTarget ?? 0) > 0);
    syncStyleControls(stage.style);
    el<HTMLElement>("pickModeControl").hidden = active === null;
    renderMaterialControls();
    inspection.syncModel();
    printability.refresh();
    fitAllBtn.disabled = !stage.modelList.some(({ root }) => root.visible);
    el<HTMLButtonElement>("fitBtn").disabled = active === null;
    panel.renderList();
  }

  function renderStats(): void {
    inspection.syncModel();
    panel.renderStats(unit);
  }

  function reportEdgeProgress(done: number, total: number): void {
    showProgress(`生成边线 ${done}/${total}`, total === 0 ? null : done / total, false);
  }

  // ------------------------------------------------------------------ display settings

  function syncStyleControls(style: DisplayStyle): void {
    edgeWidthRange.disabled = !stage.hasCadEdges;
    syncDisplayMenu(style, stage.active !== null, stage.hasCadEdges);
  }

  async function applyStyle(style: DisplayStyle): Promise<void> {
    const request = ++styleRequest;
    const canShowProgress = (): boolean => request === styleRequest && !opening.busy;
    syncStyleControls(style);
    try {
      if (canShowProgress() && style === "edges") {
        showProgress("生成边线…", null, false);
      }
      await stage.materials.setDisplayStyle(style, (done, total) => {
        if (canShowProgress()) reportEdgeProgress(done, total);
      });
    } catch (error) {
      if (request === styleRequest) toast(`切换显示模式失败：${describeError(error)}`, "error");
    } finally {
      if (request === styleRequest) syncStyleControls(stage.style);
      if (canShowProgress()) hideProgress();
    }
  }

  function renderMaterialControls(): void {
    pressure.sync();
    const active = stage.active;
    materialBtn.disabled = active === null || active.appearance.surfaces.length === 0;
    if (materialBtn.disabled) materialPanel.hidePopover();
    materialTarget.textContent = active?.name ?? "";
    for (const option of materialOptions) {
      option.setAttribute("aria-pressed", String(option.dataset["material"] === active?.appearance.preset));
    }
  }

  for (const option of materialOptions) {
    option.addEventListener("click", () => {
      stage.materials.apply(option.dataset["material"] as MaterialPreset);
    });
  }

  gridToggle.addEventListener("change", () => {
    stage.view.setGridVisible(gridToggle.checked);
  });
  // The control, not the stage, owns the default: the grid starts hidden and only the user shows it.
  stage.view.setGridVisible(gridToggle.checked);

  bindScenePresentation(stage);

  unitSelect.addEventListener("change", () => {
    unit = unitSelect.value as MeasurementUnit;
    renderStats();
    sections.updateStatus();
  });

  sourceUnitSelect.addEventListener("change", () => {
    const active = stage.active;
    const chosen = sourceUnitSelect.value as MeasurementUnit;
    if (active === null || !(chosen in UNIT_LABEL)) return;
    stage.models.setUnit(active.id, chosen);
    geometryChecks.render();
  });

  /** Edge width is a viewing preference like the controller, so it survives reloads. */
  function applyEdgeWidth(width: number, persist: boolean): void {
    edgeWidthRange.value = String(width);
    edgeWidthValue.textContent = `${width.toFixed(1)}px`;
    stage.materials.setEdgeWidth(width);
    if (persist) storePreference("edgeWidth", String(width));
  }

  edgeWidthRange.addEventListener("input", () => {
    const width = Number(edgeWidthRange.value);
    if (Number.isFinite(width)) applyEdgeWidth(width, true);
  });

  cadQualitySelect.addEventListener("change", () => {
    const value = cadQualitySelect.value as CadQuality;
    if (CAD_QUALITY_PRESETS[value] !== undefined) {
      cadQuality = value;
      toast(`CAD 精度：${CAD_QUALITY_PRESETS[value].label}（下次打开 CAD 文件生效）`);
    }
  });

  // ------------------------------------------------------------------ camera controller & projection

  /** The remembered view preferences: how this person likes to look at a model, not a property of a file. */
  function applyController(kind: ControllerKind, announce: boolean): void {
    stage.view.setController(kind);
    controllerSelect.value = kind;
    storePreference("controller", kind);
    if (announce) {
      toast(`相机控制器：${CONTROLLER_LABEL[kind]}`, "info", 2500);
    }
  }

  controllerSelect.addEventListener("change", () => {
    if (isControllerKind(controllerSelect.value)) {
      applyController(controllerSelect.value, true);
    }
  });

  function applyProjection(projection: Projection): void {
    stage.view.setProjection(projection);
    syncProjectionControls();
    storePreference("projection", projection);
  }

  function syncProjectionControls(): void {
    projectionPerspective.checked = stage.projectionKind === "perspective";
    projectionOrthographic.checked = stage.projectionKind === "orthographic";
  }

  projectionPerspective.addEventListener("change", () => applyProjection("perspective"));
  projectionOrthographic.addEventListener("change", () => applyProjection("orthographic"));

  const rememberedController = readStoredController();
  if (rememberedController !== null) {
    applyController(rememberedController, false);
  }
  const rememberedProjection = readStoredProjection();
  if (rememberedProjection !== null) {
    applyProjection(rememberedProjection);
  }
  applyEdgeWidth(readStoredEdgeWidth(), false);

  // ------------------------------------------------------------------ buttons

  /**
   * The brand is the in-app way home: it clears the scene and reframes the default view without
   * reloading. The anchor keeps its href, so ⌘/middle click still opens a clean copy.
   */
  function goHome(): void {
    stage.models.clear();
    stage.view.goTo("iso", false);
  }

  el<HTMLAnchorElement>("brandLink").addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    goHome();
  });

  openBtn.addEventListener("click", () => fileInput.click());
  el<HTMLButtonElement>("emptyOpenBtn").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const files = fileInput.files === null ? [] : [...fileInput.files];
    fileInput.value = "";
    void openFiles(files);
  });

  el<HTMLButtonElement>("pressureDemoBtn").addEventListener("click", () => {
    void openFiles([new File([pressureDemo], "压力板示例.vtp")]);
  });

  el<HTMLButtonElement>("demoBtn").addEventListener("click", () => {
    if (opening.busy) return;
    stage.models.add(createDemo(), "ORBITAL · 装配示例");
    stage.view.goTo("iso", false);
    if (stage.style === "edges") void applyStyle("edges");
  });

  cancelBtn.addEventListener("click", () => {
    opening.cancel();
  });

  shotBtn.addEventListener("click", () => {
    void (async () => {
      try {
        const dataUrl = await capture();
        const link = document.createElement("a");
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        link.href = dataUrl;
        link.download = `${stripExtension(stage.active?.name ?? "model")}-${stamp}.png`;
        link.click();
      } catch (error) {
        toast(`截图失败：${describeError(error)}`, "error");
      }
    })();
  });

  fullscreenBtn.addEventListener("click", () => {
    void (async () => {
      try {
        if (document.fullscreenElement !== null) {
          await document.exitFullscreen();
        } else {
          await el<HTMLElement>("app").requestFullscreen();
        }
      } catch (error) {
        toast(`全屏失败：${describeError(error)}`, "error");
      }
    })();
  });
  document.addEventListener("fullscreenchange", () => {
    fullscreenBtn.textContent = document.fullscreenElement === null ? "全屏" : "退出全屏";
  });

  fullscreenBtn.hidden = !document.fullscreenEnabled;
  const toolsMenu = el<HTMLElement>("toolsMenu");
  toolsMenu.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("button")) toolsMenu.hidePopover();
  }, { capture: true });

  function setSidebarOpen(open: boolean): void {
    if (open) {
      renderModelList();
      explodePanel.hidePopover();
      sidebar.showModal();
      sidebar.scrollTop = 0;
      renderGraphicsStats();
    } else sidebar.close();
    sidebarToggle.setAttribute("aria-expanded", String(open));
  }
  sidebarToggle.addEventListener("click", () => setSidebarOpen(true));
  el<HTMLButtonElement>("sidebarClose").addEventListener("click", () => setSidebarOpen(false));
  sidebar.addEventListener("close", () => {
    sidebarToggle.setAttribute("aria-expanded", "false");
    el<HTMLButtonElement>("toolsToggle").focus();
  });
  sidebar.addEventListener("click", (event) => {
    const box = sidebar.getBoundingClientRect();
    if (event.target === sidebar && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) {
      setSidebarOpen(false);
    }
  });
  const sheetHeading = sidebar.querySelector<HTMLElement>(".sidebar-heading")!;
  let sheetStartY = 0;
  sheetHeading.addEventListener("pointerdown", (event) => {
    sheetStartY = event.clientY;
    if (!(event.target as HTMLElement).closest("button")) sheetHeading.setPointerCapture(event.pointerId);
  });
  sheetHeading.addEventListener("pointerup", (event) => {
    if (event.clientY - sheetStartY > 65) setSidebarOpen(false);
  });

  createNavCube(stage, el<HTMLElement>("navCube"));
  el<HTMLButtonElement>("isoBtn").addEventListener("click", () => stage.view.goTo("iso"));
  const gesture = sliderGesture(explodeRange);
  explodeRange.addEventListener("input", () => {
    stage.commands.explode(Number(explodeRange.value) / 100, gesture());
    el<HTMLOutputElement>("explodeValue").value = `${explodeRange.value}%`;
    explodeBtn.classList.toggle("active", Number(explodeRange.value) > 0);
  });
  explodePanel.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState === "open" && stage.active?.explodeTarget === null && stage.active.parts.length > 1) {
      explodeRange.value = "50";
      explodeRange.dispatchEvent(new Event("input"));
    }
  });
  for (const [id, value] of [["assembleBtn", "0"], ["separateBtn", "100"]] as const) {
    el<HTMLButtonElement>(id).addEventListener("click", () => {
      explodeRange.value = value;
      explodeRange.dispatchEvent(new Event("input"));
    });
  }
  el<HTMLButtonElement>("fitBtn").addEventListener("click", () => {
    stage.view.fit();
  });
  fitAllBtn.addEventListener("click", () => {
    setSidebarOpen(false);
    stage.view.fitScene();
  });

  // ------------------------------------------------------------------ drag & drop

  /**
   * A dropped file loads from anywhere in the window, not just over the canvas. Without a
   * window-level preventDefault the browser's own "open this file" default takes over everywhere
   * outside #stage, which replaces the viewer with the dropped file.
   */
  let dragDepth = 0;
  const dragsFiles = (event: DragEvent): boolean =>
    event.dataTransfer !== null && [...event.dataTransfer.types].includes("Files");

  function resetDrag(): void {
    dragDepth = 0;
    dragOverlay.hidden = true;
  }

  window.addEventListener("dragenter", (event) => {
    if (!dragsFiles(event)) {
      return;
    }
    event.preventDefault();
    dragDepth += 1;
    // The workspace panel lives in the top layer, so it would hide the overlay it sits behind.
    if (sidebar.open) {
      setSidebarOpen(false);
    }
    dragOverlay.hidden = false;
  });
  window.addEventListener("dragover", (event) => {
    if (!dragsFiles(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer !== null) {
      event.dataTransfer.dropEffect = "copy";
    }
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dragOverlay.hidden = true;
    }
  });
  window.addEventListener("drop", (event) => {
    const files = dragsFiles(event) ? [...(event.dataTransfer?.files ?? [])] : [];
    resetDrag();
    if (files.length === 0) {
      return;
    }
    event.preventDefault();
    void openFiles(files);
  });
  // A drag that leaves the window never reports its final dragleave.
  window.addEventListener("blur", resetDrag);

  window.addEventListener("keydown", (event) => {
    if (sidebar.open || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
      return;
    }
    switch (event.key.toLowerCase()) {
      case "f":
        if (event.shiftKey) stage.view.fitScene();
        else stage.view.fit();
        return;
      case "g":
        gridToggle.checked = !gridToggle.checked;
        stage.view.setGridVisible(gridToggle.checked);
        return;
      case "w": {
        const next: DisplayStyle = stage.style === "solid" ? (stage.hasCadEdges ? "edges" : "wireframe") : stage.style === "edges" ? "wireframe" : stage.style === "wireframe" ? "xray" : "solid";
        void applyStyle(next);
        return;
      }
      default:
        return;
    }
  });

  // ------------------------------------------------------------------ test hooks

  const hooks: ViewerTestHooks = {
    stage,
    backend: "webgpu",
    capture,
    printability: () => printability.report(),
    runPrintability: () => printability.run(),
    cadEngine: () => cadEngineState,
    setController: (kind) => applyController(kind, false),
    setProjection: applyProjection,
  edgeOverlay: (modelId) => stage.edgeOverlayState(modelId),
    summary: () => ({
      models: stage.modelList.map((handle) => ({
        id: handle.id,
        name: handle.name,
        format: handle.format,
        triangles: handle.stats.triangles,
        vertices: handle.stats.vertices,
        visible: stage.models.isVisible(handle.id),
        sizeMm: handle.sourceUnit.mmPerUnit === null ? null : [handle.stats.size.x, handle.stats.size.y, handle.stats.size.z]
      })),
      activeId: stage.active?.id ?? null,
      style: stage.style,
      gridVisible: gridToggle.checked,
      environment: stage.environmentEnabled,
      sectionEnabled: sectionToggle.checked,
      controller: stage.controllerKind,
      projection: stage.projectionKind,
      backend: "webgpu",
      build,
      cadEngineStatus: cadEngineState.status
    })
  };
  window.__mzViewer = hooks;

  syncStyleControls(stage.style);
  renderModelList();
  renderStats();

  return {
    setCadEngineState,
    openFiles,
    reportFileOpenError: (error) => toast(`读取文件失败：${describeError(error)}`, "error", 9000)
  };
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? name : name.slice(0, dot);
}

function readStoredEdgeWidth(): number {
  const width = Number(readPreference("edgeWidth"));
  return Number.isFinite(width) && width >= 1 && width <= 4 ? width : DEFAULT_EDGE_WIDTH;
}

function readStoredController(): ControllerKind | null {
  const value = readPreference("controller");
  return value !== null && isControllerKind(value) ? value : null;
}

function readStoredProjection(): Projection | null {
  const value = readPreference("projection");
  return value === "perspective" || value === "orthographic" ? value : null;
}
