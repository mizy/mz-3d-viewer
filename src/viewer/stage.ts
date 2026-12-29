import { SectionController } from "./sectionController";
import { StageCommands } from "./stageCommands";
import {
  type RegionGesture,
  type SurfaceAnchor,
  SceneSelection,
  type PickMode,
  AnimatedDepthBounds,
  hasPoseMeshes,
  bindNavigationInput,
  CameraNavigation,
  type StandardView,
  type ViewDirection,
  type Projection,
  type CameraView,
  type ControllerKind
} from "../interaction";
import {
  partsAlongRay,
  partsInRegion,
  SectionDisplay,
  cadFaceSpans,
  importedSurfaceData,
  type TransparencyMode, type VolumeApi, type Reconstruction,
  explodeParts,
  sameEdge,
  type EdgeHit,
  disposeObject,
  applyAppearance,
  disposeAppearance,
  setMaterialPreset,
  type MaterialPreset,
  type DisplayStyle,
  type SurfaceHighlight,
  type SurfaceHit,
  PivotGizmo,
  SurfacePicker,
  type PickOptions,
  FrameLoop,
  type GraphicsFrame,
  type BudgetRoute,
  createInspectionLighting,
  type GraphicsMode,
  bindCadLayerDepth,
  ViewportRenderer
} from "../renderer";
import {
  type FaceSection,
  type InspectionDisplay,
  type SectionAxis,
  type SectionCut,
  type SectionMode,
  millimetersPerUnit,
  type MeasurementUnit,
  ModelStore,
  type Point3,
  type SurfaceDataset,
  MAX_EXPLODE
} from "../data";
import type { ParsedModel } from "../loaders";
import * as THREE from "three/webgpu";
import { ScenePresets, type ScenePreset } from "./scenePreset";
import { createModelHandle, refreshModelGeometry, type ModelHandle } from "./modelHandle";
import { ModelEdges, type EdgeProgress, type HoverTarget } from "./modelEdges";
export { DEFAULT_EDGE_WIDTH, type EdgeProgress } from "./modelEdges";
import { ExplodeController } from "./explodeController";
import { createStageApis } from "./facades";
import type { CadQuality } from "../loaders/cpu";
import { createModelLoader } from "./modelLoader";
import { ModelVisibility, visibleBounds } from "./modelVisibility";
import { createStageEvents } from "./stageEvents";
export type { ModelHandle, ModelStats } from "./modelHandle";
export type { DisplayStyle } from "../renderer";
export type { ControllerKind } from "../interaction";
export type { StandardView, ViewDirection, CameraView, Projection } from "../interaction";
export { convertLength, type MeasurementUnit } from "../data";
export type { SectionAxis, SectionCut } from "../data";
/** `exact` resolves the 3D point too; hover only needs the part and the CAD face. */
export type { PickOptions } from "../renderer";
export type { PickMode } from "../interaction";

export class Stage {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  private readonly navigation: CameraNavigation;
  get camera() { return this.navigation.camera; }
  set camera(camera) { this.navigation.camera = camera; }
  get controls() { return this.navigation.controls; }

  private readonly canvas: HTMLCanvasElement;
  private readonly grid: THREE.GridHelper;
  private readonly depthBounds: THREE.Box3[] = [];
  private readonly animatedDepth = new Map<string, AnimatedDepthBounds>();
  private readonly gridBounds = new THREE.Box3();
  private readonly lighting = createInspectionLighting();
  private readonly presets = new ScenePresets(this.scene, this.lighting.lights);
  /** ClippingGroup is the WebGPU-build way to clip: the planes live in the scene graph. */
  private readonly clippingGroup = new THREE.ClippingGroup();
  private readonly edges: ModelEdges;
  private readonly sectionDisplay = new SectionDisplay(() => this.invalidate());
  private sectionRevision = 0;
  private readonly clipping = new SectionController(this.clippingGroup, {
    volumeBounds: () => this.viewport.bounds,
    active: () => this.active, find: id => this.find(id), activate: id => this.setActive(id),
    clearHover: () => this.setHoveredSurface(null),
    invalidate: () => { this.invalidatePick(); this.invalidate(); },
    changed: () => this.events.fire("sectionsChanged")
  });
  private readonly viewport: ViewportRenderer;
  get geometry() { return this.viewport.sources; }
  get volume(): VolumeApi { return this.viewport.volume; }
  get reconstruction(): Reconstruction { return this.viewport.reconstruction; }
  set reconstruction(value: Reconstruction) {
    this.viewport.reconstruction = value;
    this.frameLoop.resetMotion();
    this.invalidate();
  }
  private readonly visibility = new ModelVisibility((handle, clearHover) => {
    if (clearHover) this.setHoveredSurface(null);
    this.edges.syncEdgeVisibility(handle);
    this.setVisible(handle.id, handle.root.visible);
  });

  private autoFaceGroup: { modelId: string; highlights: SurfaceHighlight[] } | null = null;
  private readonly handles: ModelHandle[] = [];
  private readonly explosion = new ExplodeController({
    active: () => this.active,
    fit: animate => this.fitToActive(animate),
    invalidate: () => this.invalidate(),
    moved: handle => {
      if (handle === this.active) this.clipping.applySection();
      else { this.invalidatePick(); this.invalidate(); }
    }
  });
  private readonly store = new ModelStore();
  private readonly picked = new SceneSelection<EdgeHit>(
    sameEdge,
    id => {
      const model = this.find(id);
      if (model) this.updateAppearance(model);
      this.events.fire("selectionChanged");
    },
    id => {
      const model = this.find(id);
      if (model) this.updateAppearance(model);
    }
  );
  private get hoveredSurface(): HoverTarget | null {
    const hover = this.picked.hovered;
    const mesh = hover && this.find(hover.modelId)?.parts[hover.partIndex]?.mesh;
    return hover && mesh ? { ...hover, mesh } : null;
  }
  private displayStyle: DisplayStyle = "edges";
  /** Crosshair on the point the next drag orbits around. */
  private readonly pivotGizmo = new PivotGizmo(this.scene, () => this.invalidate());
  private pivotRequest = 0;
  private pendingPivot: AbortSignal | null = null;
  /** Proxy scene and cached id buffer behind every hover and click. */
  private readonly picker: SurfacePicker;
  /** The UI projects measurements and scale after camera and model matrices settle. */
  onRender: (() => void) | null = null;
  private readonly events = createStageEvents();
  /** Register once per listener and event for this stage. */
  readonly on = this.events.on;
  /** Remove the same listener reference passed to on. */
  readonly off = this.events.off;
  readonly commands: StageCommands = new StageCommands(this);
  private readonly loader = createModelLoader(this, () => this.defaultQuality);
  private readonly apis = createStageApis(this, this.loader, this.clipping);
  readonly models = this.apis.models;
  readonly parts = this.apis.parts;
  readonly materials = this.apis.materials;
  readonly section = this.apis.sections;
  readonly view = this.apis.view;
  readonly selection = this.apis.selection;

  edgeOverlayState(modelId: string) { return this.edges.overlayState(modelId); }

  private readonly frameLoop: FrameLoop;
  private readonly gestures = new AbortController();
  constructor(renderer: THREE.WebGPURenderer, canvas: HTMLCanvasElement, private readonly defaultQuality: CadQuality = "standard") {
    this.renderer = renderer;
    this.canvas = canvas;
    this.viewport = new ViewportRenderer(renderer, this.clippingGroup, () => this.frameLoop.invalidate(),
      () => this.clipping.applySection());
    this.frameLoop = new FrameLoop(renderer, {
      camera: () => this.camera, target: () => this.controls.viewTarget,
      playing: () => this.volume.visible && this.volume.playing,
      hasVisibleGeometry: () => !!this.viewport.bounds || this.handles.some(model => model.root.visible),
      update: now => this.updateAnimation(now),
      draw: (reduced, ratio, interactive, route) => this.drawFrame(reduced, ratio, interactive, route),
      afterDraw: () => {
        this.onRender?.();
        this.events.fire("render");
      }
    });
    this.picker = new SurfacePicker(renderer, canvas, {
      camera: () => this.camera, pixelRatio: () => this.frameLoop.fullPixelRatio,
      planes: () => this.clippingGroup.clippingPlanes, pickMode: () => this.pickMode,
      showEdges: () => this.displayStyle === "edges"
    });
    this.scene.add(...this.lighting.lights);

    this.grid = new THREE.GridHelper(400, 40, 0x28413c, 0x19272a);
    this.grid.geometry.computeBoundingBox();
    this.scene.add(this.grid);
    this.scene.add(this.clippingGroup, this.sectionDisplay.root);
    this.edges = new ModelEdges(this.clippingGroup, {
      models: this.handles, viewport: this.viewport,
      style: () => this.displayStyle, hovered: () => this.hoveredSurface,
      updateAppearance: handle => this.updateAppearance(handle),
      invalidate: () => this.invalidate(), invalidatePick: () => this.invalidatePick()
    });

    this.navigation = new CameraNavigation(canvas, this.scene, {
      bounds: () => this.active?.box ?? this.viewport.bounds,
      invalidate: () => this.invalidate(),
      onFrameBounds: (x, y, z) => this.grid.position.set(x, y, z),
      onPivotCleared: () => {
        this.pivotRequest++;
        this.pivotGizmo.hide();
      }
    });
    this.controls.onPivotRotate = (point) => this.pivotGizmo.showAt(point);
    bindNavigationInput(canvas, {
      interrupt: () => { this.navigation.interrupt(); this.frameLoop.request(); },
      requestFrame: () => this.frameLoop.request(),
      pivot: (x, y, signal) => this.pivotFromPointer(x, y, signal),
      wheelWhileDragging: event => this.controls.wheelWhileDragging(event),
      releasePivot: () => this.pivotGizmo.endGesture()
    }, this.gestures.signal);
    this.invalidate();
  }

  // ---------------------------------------------------------------- models

  get modelList(): readonly ModelHandle[] { return this.handles; }

  get activeData(): SurfaceDataset | undefined { return this.store.active; }

  get active(): ModelHandle | null {
    return this.handles.find((model) => model.id === this.store.activeId) ?? null;
  }

  addModel(parsed: ParsedModel, fileName: string, loading = false): ModelHandle {
    const data = parsed.data ?? importedSurfaceData(parsed);
    const id = this.store.add(data);
    const selected = this.picked.register(id);
    const handle = createModelHandle({ id, fileName, loading, parsed, data, selected, surfaceColor: this.lighting.surfaceColor });
    this.clippingGroup.add(handle.root);
    if (parsed.format === "gltf" || hasPoseMeshes(parsed.root)) this.animatedDepth.set(id, new AnimatedDepthBounds());
    refreshModelGeometry(handle);
    handle.hasCadEdges = handle.parts.some(({ mesh }) => cadFaceSpans(mesh.geometry) !== null);
    this.viewport.attachCadBatches(handle);
    if (!loading && handle.hasCadEdges) bindCadLayerDepth(handle.data.parts, handle.parts);
    this.handles.push(handle);
    this.setActive(handle.id);
    this.updateAppearance(handle);
    this.updatePickModels();
    this.events.fire("modelsChanged");
    return handle;
  }

  /** Register appended parts on the same model, preserving every previous pick and anchor. */
  appendCadParts(handle: ModelHandle, meshes: readonly THREE.Mesh[]): void {
    for (const [offset, mesh] of meshes.entries()) {
      this.visibility.append(handle, mesh, offset);
      const surface = { mesh, material: mesh.material };
      handle.appearance.surfaces.push(surface);
      handle.appearance.byMesh.set(mesh, surface);
    }
    handle.hasCadEdges ||= meshes.some(mesh => cadFaceSpans(mesh.geometry) !== null);
    handle.appearance.applied = null;
    refreshModelGeometry(handle);
    this.viewport.attachCadBatches(handle, meshes);
    this.updateAppearance(handle);
    this.updatePickModels();
    this.clipping.applySection();
    this.events.fire("modelsChanged");
  }

  finishCadImport(handle: ModelHandle): void {
    handle.loading = false;
    this.visibility.finish(handle);
    if (handle.hasCadEdges && bindCadLayerDepth(handle.data.parts, handle.parts)) {
      handle.appearance.applied = null;
      this.updateAppearance(handle);
      this.invalidatePick();
    }
    if (handle.appearance.ghosted.size) this.edges.prepareGhostTopology(handle);
    this.invalidate();
    this.events.fire("modelsChanged");
  }

  setBytes(handleId: string, bytes: number): void {
    const handle = this.find(handleId);
    if (handle === null) {
      return;
    }
    handle.bytes = bytes;
    handle.stats.bytes = bytes;
    this.events.fire("modelsChanged");
  }

  /** @entry Assign a missing file unit and update both scene scale and assembled dimensions. */
  setSourceUnit(handleId: string, unit: MeasurementUnit): void {
    const handle = this.find(handleId);
    if (handle === null || (handle.sourceUnit.mmPerUnit !== null && !handle.sourceUnit.manualUnit)) return;
    this.applySourceUnit(handleId, { label: `${unit}（手动指定）`, mmPerUnit: millimetersPerUnit(unit), manualUnit: unit });
  }

  applySourceUnit(handleId: string, source: ModelHandle["sourceUnit"]): void {
    const handle = this.find(handleId);
    if (!handle) return;
    const mmPerUnit = source.mmPerUnit ?? 1;
    const previous = handle.sourceUnit.mmPerUnit ?? 1;
    const explode = handle.explodeTarget;
    this.explosion.cancel(handle);
    explodeParts(handle.parts, 0);
    handle.root.scale.multiplyScalar(mmPerUnit / previous);
    handle.root.updateMatrixWorld(true);
    handle.sourceUnit = source;
    handle.data.sourceUnit = handle.sourceUnit;
    refreshModelGeometry(handle);
    handle.explode = 0;
    handle.explodeTransition = null;
    this.explosion.request(handle, explode, { animate: false, fit: true });
    this.updatePickModels();
    this.events.fire("modelsChanged");
  }

  removeModel(handleId: string): void {
    this.navigation.interrupt();
    const index = this.handles.findIndex((model) => model.id === handleId);
    if (index < 0) {
      return;
    }
    const handle = this.handles[index];
    const wasActive = this.store.activeId === handleId;
    this.commands.forget(handleId);
    this.navigation.clearPivot();
    if (this.autoFaceGroup?.modelId === handleId) this.autoFaceGroup = null;
    if (this.sectionMode !== "clip") this.sectionDisplay.reset();
    if (this.hoveredSurface?.modelId === handleId) this.setHoveredSurface(null);
    this.explosion.cancel(handle);
    this.viewport.remove(handle);
    this.animatedDepth.get(handleId)?.dispose();
    this.animatedDepth.delete(handleId);
    this.clippingGroup.remove(handle.root);
    disposeAppearance(handle.appearance);
    disposeObject(handle.root);
    this.edges.remove(handle);
    this.handles.splice(index, 1);
    this.updatePickModels();

    this.picked.remove(handleId);
    this.store.remove(handleId);
    this.clipping.applySection();
    this.events.fire("modelsChanged");
    if (wasActive) this.events.fire("activeModelChanged", this.store.activeId);
  }

  setActive(handleId: string): void {
    const changed = this.store.activeId !== handleId;
    if (this.store.activate(handleId)) {
      this.navigation.interrupt();
      this.clipping.applySection();
      if (changed) this.events.fire("activeModelChanged", handleId);
    }
  }

  setVisible(handleId: string, visible: boolean): void {
    const handle = this.find(handleId);
    if (handle === null) {
      return;
    }
    handle.root.visible = visible;
    if (!visible && this.hoveredSurface?.modelId === handleId) this.setHoveredSurface(null);
    this.invalidate();
    this.invalidatePick();
    if (handle.edges !== null) {
      handle.edges.visible = visible && this.displayStyle === "edges";
    }
    this.edges.syncSelectedEdge(handle);
    this.events.fire("visibilityChanged");
  }

  isVisible(handleId: string): boolean {
    const handle = this.find(handleId);
    return handle !== null && handle.root.visible;
  }

  private updatePickModels(): void {
    this.picker.setModels(this.handles);
  }

  /** A change the cached id buffer cannot survive: visibility, section planes, part transforms. */
  private invalidatePick(): void {
    this.sectionRevision++;
    this.picker.invalidate();
  }

  private find(handleId: string): ModelHandle | null {
    return this.handles.find((model) => model.id === handleId) ?? null;
  }

  get pickMode(): PickMode {
    return this.picked.mode;
  }

  setPickMode(mode: PickMode): void {
    if (this.picked.mode === mode) return;
    this.picked.setMode(mode);
    this.invalidatePick();
  }

  selectPart(index: number | null, extend = false): void {
    const handle = this.active;
    if (!handle || (index !== null && !handle.parts[index])) return;
    if (extend) {
      if (index !== null) this.togglePartSelection([index]);
    } else this.picked.select(handle.id, index === null ? null : { partIndex: index, face: null, edge: null });
  }

  /** @entry Apply the current inspection mode to a GPU hit. */
  selectHit(hit: SurfaceHit | null, extend = false): void {
    if (hit === null) {
      this.selectPart(null, extend);
      return;
    }
    const model = this.find(hit.modelId);
    if (model === null || !model.parts[hit.partIndex]) return;
    if (this.store.activeId !== hit.modelId) this.setActive(hit.modelId);
    if (extend) this.togglePartSelection([hit.partIndex]);
    else this.picked.select(model.id, { partIndex: hit.partIndex, face: hit.face, edge: hit.edge });
  }

  togglePartSelection(indices: readonly number[]): void {
    const handle = this.active;
    if (!handle) return;
    const valid = indices.filter(index => handle.parts[index]);
    if (valid.length) this.picked.setParts(handle.id, valid, "toggle");
  }

  /** @entry Apply left-to-right window or right-to-left crossing selection on the active model. */
  selectRegion(region: RegionGesture): number[] {
    const handle = this.active;
    if (!handle?.root.visible) return [];
    this.syncDepthRange();
    this.setHoveredSurface(null);
    const view = this.pickView();
    const parts = partsInRegion(handle.parts, view, region);
    if (region.x1 < region.x0) {
      const seen = new Set(parts);
      for (const part of this.sectionDisplay.crossingParts(handle.id, view, region, this.sectionRevision)) {
        if (!seen.has(part)) { parts.push(part); seen.add(part); }
      }
    }
    this.picked.setParts(handle.id, parts, region.mode);
    return parts;
  }

  /** @entry Find the visible scene's part surfaces under a pointer from front to back. */
  partsAt(clientX: number, clientY: number) {
    const sources = this.handles.flatMap(model => model.root.visible
      ? model.parts.map(({ mesh }, index) => ({ mesh, index, modelId: model.id })) : []);
    this.syncDepthRange();
    const view = this.pickView();
    const parts = partsAlongRay(sources, view, clientX, clientY).map(hit => ({ ...sources[hit.index], distance: hit.distance }));
    const section = this.sectionDisplay.pick(clientX, clientY, view.camera, view.viewport, this.sectionRevision);
    if (!section) return parts;
    const index = parts.findIndex(part => part.mesh === section.hit.mesh);
    if (index >= 0 && parts[index].distance <= section.distance) return parts;
    if (index >= 0) parts.splice(index, 1);
    parts.push({ modelId: section.hit.modelId, mesh: section.hit.mesh, index: section.hit.partIndex, distance: section.distance });
    return parts.sort((a, b) => a.distance - b.distance);
  }

  private pickView() {
    return { camera: this.camera, viewport: this.canvas.getBoundingClientRect(), planes: this.clippingGroup.clippingPlanes };
  }

  setHoveredSurface(hit: SurfaceHit | null): void {
    this.picked.hover(hit && { modelId: hit.modelId, partIndex: hit.partIndex, edge: hit.edge, face: hit.face });
  }

  /** @entry Change the active model's material without changing its display mode. */
  setActiveMaterial(preset: MaterialPreset): void {
    if (this.active) this.setMaterialPreset(this.active.id, preset);
  }

  /** @entry Change one specific model's material without depending on active selection. */
  setMaterialPreset(modelId: string, preset: MaterialPreset): void {
    const handle = this.find(modelId);
    if (handle === null) return;
    setMaterialPreset(handle.appearance, preset, this.lighting.surfaceColor);
    this.updateAppearance(handle);
    this.events.fire("materialChanged");
  }

  private updateAppearance(handle: ModelHandle): void {
    this.invalidate();
    const selected: SurfaceHighlight[] = [];
    if (this.autoFaceGroup?.modelId === handle.id) {
      selected.push(...this.autoFaceGroup.highlights);
    } else if (handle.selectedEdge === null) {
      for (const index of handle.selectedParts) {
        const mesh = handle.parts[index]?.mesh;
        if (mesh) selected.push({ mesh, face: index === handle.selectedPart ? handle.selectedFace : null });
      }
    }
    const hover = this.hoveredSurface?.modelId === handle.id ? this.hoveredSurface : null;
    const hovered = hover?.edge === null ? hover : null;
    applyAppearance(handle.appearance, this.displayStyle, selected, hovered);
    this.edges.syncSelectedEdge(handle);
    this.edges.syncHoveredEdge();
  }

  /** @entry Preview automatic source face groups without replacing the selection. */
  showAutoFaceGroup(partIndex: number, indices: readonly number[]): void {
    const previous = this.autoFaceGroup;
    const handle = this.active;
    const mesh = handle?.parts[partIndex]?.mesh;
    this.autoFaceGroup = null;
    const spans = mesh && cadFaceSpans(mesh.geometry);
    if (handle && mesh && spans && indices.length) {
      const merged: { start: number; count: number }[] = [];
      for (const i of indices) {
        const span = spans[i];
        if (!span) continue;
        const last = merged.at(-1);
        if (last && last.start + last.count === span.start) last.count += span.count;
        else merged.push({ ...span });
      }
      this.autoFaceGroup = { modelId: handle.id, highlights: merged.map(face => ({ mesh, face })) };
    }
    const oldModel = previous && this.find(previous.modelId);
    if (oldModel && oldModel !== handle) this.updateAppearance(oldModel);
    if (handle && (previous || this.autoFaceGroup)) this.updateAppearance(handle);
  }

  /** @entry Resolve part, CAD face and optional surface point from the WebGPU pick buffer. */
  async pick(clientX: number, clientY: number, options: PickOptions = {}): Promise<SurfaceHit | null> {
    if (this.handles.length === 0) return null;
    this.syncDepthRange();
    if (this.sectionMode !== "fill" || !this.sectionDisplay.root.visible) return this.picker.pick(clientX, clientY, options);
    const view = this.pickView();
    const revision = this.sectionRevision;
    const section = this.sectionDisplay.pick(clientX, clientY, view.camera, view.viewport, revision);
    if (!section) return this.picker.pick(clientX, clientY, options);
    const pose = view.camera.matrixWorld.clone(), projection = view.camera.projectionMatrix.clone();
    const actual = await this.picker.pick(clientX, clientY, { ...options, exact: true });
    if (revision !== this.sectionRevision || view.camera !== this.camera) return null;
    if (!options.pointAtPress &&
        (!pose.equals(this.camera.matrixWorld) || !projection.equals(this.camera.projectionMatrix))) return null;
    const depth = actual?.localPoint ? -actual.mesh.localToWorld(actual.localPoint.clone()).applyMatrix4(pose.invert()).z : Infinity;
    const hit = section.depth < depth - 1e-6 ? section.hit : actual;
    return hit && (options.exact ? hit : { ...hit, localPoint: null });
  }

  /** @entry Make the surface point under a left press the point the next drag orbits around. */
  private async pivotFromPointer(clientX: number, clientY: number, signal: AbortSignal): Promise<void> {
    this.navigation.clearPivot();
    if (!this.handles.length) return;
    const request = this.pivotRequest;
    const rotation = this.camera.quaternion.clone();
    this.pivotGizmo.beginGesture();
    this.pendingPivot = signal;
    try {
      const hit = await this.pick(clientX, clientY, { exact: true, pointAtPress: true });
      if (signal.aborted || request !== this.pivotRequest || !hit?.localPoint) return;
      this.navigation.setPivot(hit.mesh.localToWorld(hit.localPoint.clone()), rotation);
    } finally {
      if (this.pendingPivot === signal) this.pendingPivot = null;
    }
  }

  /** Project an interaction anchor through the current part pose and clipping planes. */
  locateAnchor(anchor: SurfaceAnchor): { world: Point3; ndc: Point3 | null } | null {
    const mesh = this.find(anchor.modelId)?.parts[anchor.partIndex]?.mesh;
    if (!mesh) return null;
    const world = mesh.localToWorld(new THREE.Vector3(...anchor.localPoint));
    for (let node: THREE.Object3D | null = mesh; node; node = node.parent) {
      if (!node.visible) return { world: world.toArray(), ndc: null };
    }
    return { world: world.toArray(), ndc: this.projectVisiblePoint(world)?.toArray() ?? null };
  }

  projectVisiblePoint(world: THREE.Vector3): THREE.Vector3 | null {
    if (this.clippingGroup.clippingPlanes.some((plane) => plane.distanceToPoint(world) < -1e-7)) return null;
    const point = world.clone().project(this.camera);
    return point.z >= 0 && point.z <= 1 ? point : null;
  }

  setPartVisible(index: number, visible: boolean): void {
    const handle = this.active;
    if (!handle?.parts[index]) return;
    this.visibility.change(handle, [index], visible);
  }

  setAssemblyVisible(path: readonly number[], visible: boolean): void {
    if (this.active) this.visibility.assembly(this.active, path, visible);
  }

  applyVisibility(id: string, state: Uint8Array): void {
    const handle = this.find(id);
    if (!handle) return;
    this.visibility.restore(handle, state);
    handle.appearance.applied = null;
    this.updateAppearance(handle);
    if (handle.appearance.ghosted.size) this.edges.prepareGhostTopology(handle);
  }

  isolatePart(index: number): void {
    const handle = this.active;
    if (!handle?.parts[index]) return;
    this.visibility.isolate(handle, new Set([index]));
    this.selectPart(index);
  }

  /** @entry Apply bulk display actions to the active model's selection. */
  hideSelectedParts(): void {
    const handle = this.active;
    if (handle?.selectedParts.size) this.visibility.change(handle, [...handle.selectedParts], false);
  }

  isolateSelectedParts(): void {
    const handle = this.active;
    if (handle?.selectedParts.size) this.visibility.isolate(handle, handle.selectedParts);
  }

  toggleSelectedGhost(): void {
    const handle = this.active;
    if (!handle?.selectedParts.size) return;
    const meshes = [...handle.selectedParts].map(index => handle.parts[index].mesh);
    const allGhosted = meshes.every(mesh => handle.appearance.ghosted.has(mesh));
    for (const mesh of meshes) {
      if (allGhosted) handle.appearance.ghosted.delete(mesh);
      else handle.appearance.ghosted.add(mesh);
    }
    handle.appearance.applied = null;
    this.updateAppearance(handle);
    this.edges.syncEdgeVisibility(handle);
    this.invalidatePick();
    if (handle.appearance.ghosted.size) this.edges.prepareGhostTopology(handle);
    this.events.fire("visibilityChanged");
  }

  showAllParts(): void {
    const handle = this.active;
    if (!handle) return;
    this.visibility.showAll(handle);
  }

  /** @entry Restore every model and part in the scene. */
  showAllModels(): void {
    for (const handle of this.handles) this.visibility.showAll(handle);
  }

  // ---------------------------------------------------------------- display style

  get hasCadEdges(): boolean { return this.handles.some(model => model.hasCadEdges); }

  get style(): DisplayStyle {
    return this.displayStyle === "edges" && !this.hasCadEdges ? "solid" : this.displayStyle;
  }

  /** Build CAD face boundaries lazily when their overlay is requested. */
  async setDisplayStyle(style: DisplayStyle, onEdgeProgress?: EdgeProgress): Promise<void> {
    if (this.displayStyle !== style) {
      this.displayStyle = style;
      this.setHoveredSurface(null);
      this.invalidatePick();
    }
    this.invalidate();
    // Apply every surface immediately, before awaiting any edge calculation.
    for (const handle of this.handles) {
      this.updateAppearance(handle);
      if (style !== "edges") {
        handle.edgeBuild?.abort.abort();
        if (handle.edges !== null) {
          handle.edges.visible = false;
        }
      }
    }
    if (style !== "edges") return;
    for (const handle of [...this.handles]) {
      if (this.displayStyle !== "edges") break;
      if (!this.handles.includes(handle)) continue;
      await this.edges.ensureEdges(handle, onEdgeProgress);
      if (handle.edges !== null) {
        handle.edges.visible = handle.root.visible && this.displayStyle === "edges";
        this.invalidatePick();
        this.invalidate();
      }
    }
  }

  /** @deprecated CAD face boundaries are independent of mesh crease angle. */
  setEdgeAngle(angleDeg: number): void { this.currentEdgeAngle = angleDeg; }

  private currentEdgeAngle = 30;
  edgeAngle(): number {
    return this.currentEdgeAngle;
  }

  setEdgeWidth(width: number): void { this.edges.setEdgeWidth(width); }

  /** @entry Explode only the active model; physical dimensions remain assembled dimensions. */
  setExplode(ratio: number, animate = true): void {
    const handle = this.active;
    if (handle === null || handle.loading || handle.parts.length < 2 || !Number.isFinite(ratio)) return;
    this.explosion.request(handle, THREE.MathUtils.clamp(ratio, 0, MAX_EXPLODE), { animate, fit: true });
  }

  restoreExplode(id: string, target: number | null): void {
    const handle = this.find(id);
    if (!handle) return;
    this.explosion.request(handle, target, { animate: false, fit: this.active === handle });
    this.events.fire("modelsChanged");
  }

  get explodePlanning(): boolean {
    const handle = this.active;
    return handle !== null && this.explosion.planning(handle);
  }

  // ---------------------------------------------------------------- camera / section

  setGridVisible(visible: boolean): void {
    this.grid.visible = visible;
    this.invalidate();
  }

  get controllerKind(): ControllerKind {
    return this.controls.kind;
  }

  /** Reflections on or off; off is the flat, purely analytic lighting the viewer started with. */
  get environmentEnabled(): boolean {
    return this.presets.reflections;
  }

  setEnvironment(enabled: boolean): void {
    this.presets.setEnvironment(enabled);
    this.invalidate();
  }

  get scenePreset(): ScenePreset { return this.presets.current; }

  /** @entry Select the background, lighting and reflection environment together. */
  setScenePreset(preset: ScenePreset): void {
    this.presets.set(preset);
    this.invalidate();
  }

  get transparencyMode(): TransparencyMode { return this.viewport.transparencyMode; }
  get activeTransparency(): TransparencyMode { return this.viewport.activeTransparency; }

  /** @entry Choose how eligible translucent fragments are combined. */
  setTransparencyMode(mode: TransparencyMode): void {
    this.viewport.transparencyMode = mode;
    this.invalidate();
  }

  setController(kind: ControllerKind): void { this.navigation.setController(kind); }

  setSections(cuts: readonly SectionCut[]): void { this.clipping.setSections(cuts); }
  get sections(): readonly SectionCut[] { return this.clipping.sections; }
  get sectionMode(): SectionMode { return this.clipping.sectionMode; }
  get sectionStatus() { return this.sectionDisplay.status; }
  get sectionMeasurements() { return this.sectionDisplay.measurements; }
  sectionTravel(axis: SectionAxis | "face"): number { return this.clipping.sectionTravel(axis); }
  setSectionMode(mode: SectionMode): void { this.clipping.setSectionMode(mode); }
  get faceSection(): FaceSection | null { return this.clipping.faceSection; }
  setFaceSection(section: FaceSection | null): void { this.clipping.setFaceSection(section); }
  placeFaceSection(hit: SurfaceHit | null): boolean { return this.clipping.placeFaceSection(hit); }

  /** @entry Capture the active model's display and selection by stable part index. */
  captureInspectionDisplay(): InspectionDisplay | null {
    const handle = this.active;
    if (!handle || handle.loading) return null;
    const hidden: number[] = [], ghosted: number[] = [];
    for (const [index, { mesh }] of handle.parts.entries()) {
      if (!mesh.visible) hidden.push(index);
      if (handle.appearance.ghosted.has(mesh)) ghosted.push(index);
    }
    return { visible: handle.root.visible, hidden, ghosted, selected: [...handle.selectedParts],
      explode: handle.explodeTarget === null ? null : handle.explode,
      cuts: [...this.sections], faceSection: this.faceSection, sectionMode: this.sectionMode };
  }

  restoreInspectionSelection(indices: readonly number[]): void {
    const handle = this.active;
    if (handle && !handle.loading) this.picked.setParts(handle.id, indices.filter(index => handle.parts[index]));
  }

  restoreInspectionDisplay(display: InspectionDisplay): void {
    const handle = this.active;
    if (!handle || handle.loading) return;
    if (handle.explodeTarget !== display.explode || handle.explode !== (display.explode ?? 0) || handle.explodeTransition) {
      this.explosion.request(handle, display.explode, { animate: false, fit: false });
    }
    const hidden = new Set(display.hidden), ghosted = new Set(display.ghosted);
    handle.appearance.ghosted.clear();
    for (const [index, { mesh }] of handle.parts.entries()) {
      mesh.visible = !hidden.has(index);
      if (ghosted.has(index)) handle.appearance.ghosted.add(mesh);
    }
    handle.appearance.applied = null;
    this.setVisible(handle.id, display.visible);
    this.setSectionMode(display.sectionMode ?? "clip");
    this.setSections(display.cuts);
    this.setFaceSection(display.faceSection);
    this.restoreInspectionSelection(display.selected);
    this.edges.syncEdgeVisibility(handle);
    if (ghosted.size) this.edges.prepareGhostTopology(handle);
  }

  fitToActive(animate = false): void {
    const box = this.active?.box ?? this.viewport.bounds;
    if (box && !box.isEmpty()) this.navigation.fitBounds(box, animate);
  }

  /** @entry Frame all visible geometry, without changing the active model. */
  fitToScene(): void {
    const bounds = visibleBounds(this.handles, this.viewport.bounds);
    if (!bounds.isEmpty()) this.navigation.fitBounds(bounds, true);
  }

  setLightBackground(light: boolean): void {
    this.presets.setLightBackground(light);
    this.invalidate();
  }

  get orthographicUnitsPerPixel(): number | null {
    return this.navigation.orthographicUnitsPerPixel;
  }

  fitToPart(index: number): void {
    const part = this.active?.parts[index];
    if (!part) return;
    this.setVisible(this.active!.id, true);
    this.setPartVisible(index, true);
    this.navigation.fitBounds(new THREE.Box3().setFromObject(part.mesh), true);
  }

  setStandardView(view: StandardView, animate = true): void { this.navigation.setStandardView(view, animate); }
  setViewDirection(direction: ViewDirection, animate = true): void { this.navigation.setViewDirection(direction, animate); }
  get projectionKind(): Projection { return this.navigation.projectionKind; }
  captureCameraView(): CameraView { return this.navigation.captureCameraView(); }
  restoreCameraView(view: CameraView): void {
    this.navigation.restoreCameraView(view);
    this.frameLoop.resetMotion();
  }
  setProjection(projection: Projection): void { this.navigation.setProjection(projection); }
  get viewportAspect(): number { return this.navigation.viewportAspect; }
  rotateView(horizontal: number, vertical: number): void { this.navigation.rotateView(horizontal, vertical); }


  get graphicsMode(): GraphicsMode { return this.frameLoop.graphicsMode; }
  get isNavigationReduced(): boolean { return this.frameLoop.isNavigationReduced; }
  get graphicsFrame(): GraphicsFrame | null { return this.frameLoop.graphicsFrame; }
  setGraphicsMode(mode: GraphicsMode): void { this.frameLoop.setGraphicsMode(mode); }
  private invalidate(): void { this.frameLoop.invalidate(); }
  /** @entry Render after an external animation mixer, pose, or transform has changed a model. */
  requestRender(): void { this.invalidate(); }
  captureNextFrame(): Promise<string> { return this.frameLoop.captureNextFrame(); }

  resize(): void {
    const width = Math.max(this.canvas.clientWidth, 1);
    const height = Math.max(this.canvas.clientHeight, 1);
    this.frameLoop.resize(width, height);
    this.navigation.resize(width, height);
  }

  private syncDepthRange(): void {
    this.depthBounds.length = 0;
    if (this.viewport.bounds) this.depthBounds.push(this.viewport.bounds);
    for (const model of this.handles) {
      if (!model.root.visible) continue;
      const pose = this.animatedDepth.get(model.id);
      this.depthBounds.push(pose ? pose.update(model.root) : model.box);
    }
    if (this.grid.visible && this.grid.geometry.boundingBox) {
      this.depthBounds.push(this.gridBounds.copy(this.grid.geometry.boundingBox).translate(this.grid.position));
    }
    const backdrop = this.presets.syncBackdrop(this.handles);
    if (backdrop) this.depthBounds.push(backdrop);
    this.navigation.updateDepthRange(this.depthBounds);
  }

  private drawFrame(reduced: boolean, ratio: number, navigation = false,
    route: BudgetRoute = reduced ? "combined" : "full"): GraphicsFrame {
    this.syncDepthRange();
    this.pivotGizmo.sync(this.camera, this.renderer);
    this.sectionDisplay.sync({ revision: this.sectionRevision, mode: this.sectionMode,
      width: this.edges.width, planes: this.clippingGroup.clippingPlanes, models: this.handles, activeId: this.active?.id ?? null });
    this.lighting.setDepthRange(this.camera.position.distanceTo(this.controls.target), this.navigation.viewRadius());
    return this.viewport.draw({ scene: this.scene, camera: this.camera,
      models: this.handles, style: this.style, pixelRatio: ratio, route, navigation,
      outputRatio: navigation ? this.frameLoop.fullPixelRatio : ratio });
  }

  private updateAnimation(now: number): void {
    this.viewport.volume.tick(now);
    this.explosion.update(this.handles, now);
    // Keep the press pose until the depth readback has resolved. Navigation input buffers its drag in the meantime.
    if (!this.pendingPivot || this.pendingPivot.aborted) this.navigation.update(now);
  }

  dispose(): void {
    if (this.gestures.signal.aborted) return;
    this.gestures.abort();
    this.loader.dispose();
    this.commands.clear();
    this.frameLoop.dispose();
    for (const bounds of this.animatedDepth.values()) bounds.dispose();
    this.animatedDepth.clear();
    this.viewport.dispose();
    this.sectionDisplay.dispose();
    this.onRender = null;
    this.events.dispose();
    this.presets.dispose();
    for (const handle of [...this.handles]) this.removeModel(handle.id);
    this.edges.dispose();
    this.picker.dispose();
    this.pivotGizmo.dispose();
    disposeObject(this.grid);
    this.navigation.dispose();
    this.renderer.dispose();
  }
}
