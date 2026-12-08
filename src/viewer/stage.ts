import type { RegionGesture } from "../interaction/picking/region";
import { partsAlongRay } from "../renderer/geometry/partQueries";
import { partsInRegion } from "../renderer/geometry/regionPick";
import { SectionDisplay } from "../renderer/geometry/sectionDisplay";
import type { FaceSection, InspectionDisplay, SectionAxis, SectionCut, SectionMode } from "../data/catalog/inspectionView";
import { faceSectionFromHit, orientedSectionPlane, sectionDepth } from "../renderer/geometry/sectionPlane";
import { inAssembly } from "../data/catalog/assembly";
import { cadFaceSpans } from "../renderer/geometry/cadFaces";
import { millimetersPerUnit, type MeasurementUnit } from "../data/catalog/units";
import type { SurfaceAnchor } from "../interaction/inspection/measurement";
import { SceneSelection, type PickMode } from "../interaction/picking/selection";
import { AnimatedDepthBounds, hasPoseMeshes } from "../interaction/navigation/animatedDepthBounds";
import { bindNavigationInput } from "../interaction/navigation/navigationInput";
import { importedSurfaceData } from "../renderer/geometry/importedSurfaces";
import { ModelStore } from "../data/catalog/modelStore";
import type { Point3 } from "../data/arrays/surface";
import { surfaceCounts, type SurfaceDataset } from "../data/catalog/dataset";
import * as THREE from "three/webgpu";
import { CameraNavigation, type StandardView, type ViewDirection, type Projection, type CameraView } from "../interaction/navigation/cameraNavigation";
import type { ControllerKind } from "../interaction/navigation/controller";
import { createStudioEnvironment } from "../renderer/geometry/environment";
import { boxBounds, collectParts, explodeParts, setExplodeOffsets, type ExplodePart } from "../renderer/geometry/explode";
import type { ExplodeRequest, ExplodeResponse } from "../renderer/geometry/explode.worker";
import { MAX_EXPLODE, planExplodeLayout } from "../data/arrays/explodeLayout";
import { createEdges, sameEdge, type EdgeHit } from "../renderer/geometry/buildEdges";
import { EdgeHighlight } from "../renderer/geometry/edgeHighlight";
import type { CadFaceSpan } from "../data/arrays/cadFaces";
import { disposeObject } from "../renderer/frames/dispose";
import type { ParsedModel } from "../loaders/mesh/types";
import { createAppearance, applyAppearance, disposeAppearance, setMaterialPreset, SELECTED_EDGE_COLOR, type MaterialPreset, type ModelAppearance, type DisplayStyle, type SurfaceHighlight } from "../renderer/geometry/appearance";
import type { SurfaceHit } from "../renderer/geometry/surfaceHit";
import { PivotGizmo } from "../renderer/frames/pivotGizmo";
import { SurfacePicker, type PickOptions } from "../renderer/geometry/surfacePicker";
import { FrameLoop, type GraphicsFrame } from "../renderer/frames/frameLoop";
import { createInspectionLighting } from "../renderer/geometry/inspectionLighting";
import type { GraphicsMode } from "../renderer/frames/navigationQuality";
import { bindCadLayerDepth } from "../renderer/geometry/cadLayerDepth";
import { takeCadBatches } from "../renderer/geometry/cadBatches";
import { ViewportRenderer } from "../renderer/frames/viewportRenderer";
export type { DisplayStyle } from "../renderer/geometry/appearance";
export type { ControllerKind } from "../interaction/navigation/controller";
export type { StandardView, ViewDirection, CameraView, Projection } from "../interaction/navigation/cameraNavigation";
export { convertLength, type MeasurementUnit } from "../data/catalog/units";
export type { SectionAxis, SectionCut } from "../data/catalog/inspectionView";
/** `exact` resolves the 3D point too; hover only needs the part and the CAD face. */
export type { PickOptions } from "../renderer/geometry/surfacePicker";
export type { PickMode } from "../interaction/picking/selection";

export type ModelStats = {
  vertices: number;
  triangles: number;
  bytes: number;
  /** Assembled bounding box in mm when source units are known, otherwise file coordinates. */
  size: THREE.Vector3;
};

export type ModelHandle = {
  data: SurfaceDataset;
  loading: boolean;
  id: string;
  name: string;
  format: string;
  sourceUnit: ParsedModel["sourceUnit"];
  root: THREE.Object3D;
  bytes: number;
  box: THREE.Box3;
  stats: ModelStats;
  edges: THREE.Group | null;
  /** @deprecated CAD boundaries do not use a crease-angle threshold. */
  edgeAngleUsed: number | null;
  hasCadEdges: boolean;
  edgeBuild: { abort: AbortController; promise: Promise<void> } | null;
  parts: ExplodePart[];
  appearance: ModelAppearance;
  selectedPart: number | null;
  selectedParts: ReadonlySet<number>;
  selectedFace: CadFaceSpan | null;
  selectedEdge: EdgeHit | null;
  explode: number;
  /** Null until this model first uses the explode control. */
  explodeTarget: number | null;
  explodeTransition: { from: number; started: number } | null;
};

export type EdgeProgress = (done: number, total: number) => void;
type HoverTarget = SurfaceHighlight & Readonly<{ modelId: string; edge: EdgeHit | null }>;
type ExplodeOptions = { animate: boolean; fit: boolean };
type ExplodeJob = { worker: Worker; options: ExplodeOptions };

export const DEFAULT_EDGE_WIDTH = 1;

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
  /** Reflections: without these, glass and bare metal have nothing to mirror. */
  private readonly environment = createStudioEnvironment();
  private readonly lighting = createInspectionLighting();
  private environmentOn = true;
  /** ClippingGroup is the WebGPU-build way to clip: the planes live in the scene graph. */
  private readonly clippingGroup = new THREE.ClippingGroup();
  private readonly modelEdges = new THREE.Group();
  private readonly sectionDisplay = new SectionDisplay(() => this.invalidate());
  private sectionRevision = 0;
  private sectionPresentation: SectionMode = "clip";
  private readonly viewport: ViewportRenderer;
  private readonly importVisibility = new WeakMap<ModelHandle, Map<string, boolean>>();
  private readonly explodeLayouts = new WeakSet<ExplodePart[]>();
  private readonly explodeJobs = new WeakMap<ModelHandle, ExplodeJob>();
  private autoFaceGroup: { modelId: string; highlights: SurfaceHighlight[] } | null = null;
  private readonly models: ModelHandle[] = [];
  private readonly store = new ModelStore();
  private readonly selection = new SceneSelection<EdgeHit>(sameEdge, (id) => {
    const model = this.find(id);
    if (model) this.updateAppearance(model);
  });
  private get hoveredSurface(): HoverTarget | null {
    const hover = this.selection.hovered;
    const mesh = hover && this.find(hover.modelId)?.parts[hover.partIndex]?.mesh;
    return hover && mesh ? { ...hover, mesh } : null;
  }
  private readonly hoveredEdge = new EdgeHighlight(this.clippingGroup, 0xffb733, 2.5);
  private readonly selectedEdges = new Map<string, EdgeHighlight>();
  private displayStyle: DisplayStyle = "edges";
  private sectionCuts: readonly SectionCut[] = [];
  private readonly faceSections = new WeakMap<ModelHandle, FaceSection>();
  /** Crosshair on the point the next drag orbits around. */
  private readonly pivotGizmo = new PivotGizmo(this.scene, () => this.invalidate());
  private pivotRequest = 0;
  private pendingPivot: AbortSignal | null = null;
  /** Proxy scene and cached id buffer behind every hover and click. */
  private readonly picker: SurfacePicker;
  /** The UI projects measurements and scale after camera and model matrices settle. */
  onRender: (() => void) | null = null;
  private readonly frameLoop: FrameLoop;
  private readonly gestures = new AbortController();
  constructor(renderer: THREE.WebGPURenderer, canvas: HTMLCanvasElement) {
    this.renderer = renderer;
    this.canvas = canvas;
    this.viewport = new ViewportRenderer(renderer, this.clippingGroup);
    this.frameLoop = new FrameLoop(renderer, {
      camera: () => this.camera, target: () => this.controls.viewTarget,
      hasVisibleGeometry: () => this.models.some(model => model.root.visible),
      update: now => this.updateAnimation(now),
      draw: (reduced, ratio) => this.drawFrame(reduced, ratio),
      afterDraw: () => this.onRender?.()
    });
    this.picker = new SurfacePicker(renderer, canvas, {
      camera: () => this.camera, pixelRatio: () => this.frameLoop.fullPixelRatio,
      planes: () => this.clippingGroup.clippingPlanes, pickMode: () => this.pickMode,
      showEdges: () => this.displayStyle === "edges"
    });
    this.scene.background = new THREE.Color(0x090d12);
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.5;
    this.scene.add(...this.lighting.lights);

    this.grid = new THREE.GridHelper(400, 40, 0x28413c, 0x19272a);
    this.grid.geometry.computeBoundingBox();
    this.scene.add(this.grid);
    this.scene.add(this.clippingGroup, this.sectionDisplay.root);
    this.clippingGroup.add(this.modelEdges);

    this.navigation = new CameraNavigation(canvas, this.scene, {
      bounds: () => this.active?.box ?? null,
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

  get modelList(): readonly ModelHandle[] {
    return this.models;
  }

  get activeData(): SurfaceDataset | undefined { return this.store.active; }

  get active(): ModelHandle | null {
    return this.models.find((model) => model.id === this.store.activeId) ?? null;
  }

  addModel(parsed: ParsedModel, fileName: string, loading = false): ModelHandle {
    const data = parsed.data ?? importedSurfaceData(parsed);
    const id = this.store.add(data);
    const selected = this.selection.register(id);
    const sourceAppearance = ["step", "iges", "brep", "vtp"].includes(parsed.format);
    const handle: ModelHandle = {
      data,
      loading,
      id,
      name: fileName,
      format: parsed.format,
      sourceUnit: parsed.sourceUnit,
      root: parsed.root,
      bytes: 0,
      box: new THREE.Box3(),
      stats: { vertices: 0, triangles: 0, bytes: 0, size: new THREE.Vector3() },
      edges: null,
      edgeAngleUsed: null, hasCadEdges: false,
      edgeBuild: null,
      parts: [],
      appearance: createAppearance(parsed.root, this.lighting.surfaceColor, sourceAppearance ? "original" : "gray"),
      get selectedPart() { return selected.current?.partIndex ?? null; },
      get selectedParts() { return selected.parts; },
      get selectedFace() { return selected.current?.face ?? null; },
      get selectedEdge() { return selected.current?.edge ?? null; },
      explode: 0,
      explodeTarget: null,
      explodeTransition: null
    };
    this.clippingGroup.add(handle.root);
    if (parsed.format === "gltf" || hasPoseMeshes(parsed.root)) this.animatedDepth.set(id, new AnimatedDepthBounds());
    this.recomputeBounds(handle);
    handle.parts = collectParts(handle.root, handle.box);
    handle.hasCadEdges = handle.parts.some(({ mesh }) => cadFaceSpans(mesh.geometry) !== null);
    this.attachCadBatches(handle);
    if (!loading && handle.hasCadEdges) bindCadLayerDepth(handle.data.parts, handle.parts);
    this.models.push(handle);
    this.setActive(handle.id);
    this.updateAppearance(handle);
    this.updatePickModels();
    return handle;
  }

  /** Register appended parts on the same model, preserving every previous pick and anchor. */
  appendCadParts(handle: ModelHandle, meshes: readonly THREE.Mesh[]): void {
    const rules = this.importVisibility.get(handle);
    for (const [offset, mesh] of meshes.entries()) {
      if (rules) {
        let key = "";
        mesh.visible = rules.get(key) ?? true;
        for (const entry of handle.data.parts[handle.parts.length + offset]?.assemblyPath ?? []) {
          key += "/" + entry.id;
          mesh.visible = rules.get(key) ?? mesh.visible;
        }
      }
      const surface = { mesh, material: mesh.material };
      handle.appearance.surfaces.push(surface);
      handle.appearance.byMesh.set(mesh, surface);
    }
    handle.hasCadEdges ||= meshes.some(mesh => cadFaceSpans(mesh.geometry) !== null);
    handle.appearance.applied = null;
    this.recomputeBounds(handle);
    handle.parts = collectParts(handle.root, handle.box);
    this.attachCadBatches(handle, meshes);
    this.updateAppearance(handle);
    this.updatePickModels();
    this.applySection();
  }

  finishCadImport(handle: ModelHandle): void {
    handle.loading = false;
    this.importVisibility.delete(handle);
    if (handle.hasCadEdges && bindCadLayerDepth(handle.data.parts, handle.parts)) {
      handle.appearance.applied = null;
      this.updateAppearance(handle);
      this.invalidatePick();
    }
    if (handle.appearance.ghosted.size) this.prepareGhostTopology(handle);
    this.invalidate();
  }

  private attachCadBatches(handle: ModelHandle, added?: readonly THREE.Mesh[]): void {
    const buffers = takeCadBatches(handle.root);
    if (!buffers.length) return;
    this.viewport.attach(handle, added ?? handle.parts.map(({ mesh }) => mesh), buffers);
  }

  setBytes(handleId: string, bytes: number): void {
    const handle = this.find(handleId);
    if (handle === null) {
      return;
    }
    handle.bytes = bytes;
    handle.stats.bytes = bytes;
  }

  /** @entry Assign a missing file unit and update both scene scale and assembled dimensions. */
  setSourceUnit(handleId: string, unit: MeasurementUnit): void {
    const handle = this.find(handleId);
    if (handle === null || (handle.sourceUnit.mmPerUnit !== null && !handle.sourceUnit.manualUnit)) return;
    const mmPerUnit = millimetersPerUnit(unit);
    const previous = handle.sourceUnit.mmPerUnit ?? 1;
    const explode = handle.explodeTarget;
    this.cancelExplodeLayout(handle);
    explodeParts(handle.parts, 0);
    handle.root.scale.multiplyScalar(mmPerUnit / previous);
    handle.root.updateMatrixWorld(true);
    handle.sourceUnit = { label: `${unit}（手动指定）`, mmPerUnit, manualUnit: unit };
    handle.data.sourceUnit = handle.sourceUnit;
    this.recomputeBounds(handle);
    handle.parts = collectParts(handle.root, handle.box);
    handle.explode = 0;
    handle.explodeTransition = null;
    this.requestExplode(handle, explode, { animate: false, fit: true });
    this.updatePickModels();
  }

  removeModel(handleId: string): void {
    this.navigation.interrupt();
    const index = this.models.findIndex((model) => model.id === handleId);
    if (index < 0) {
      return;
    }
    const handle = this.models[index];
    this.navigation.clearPivot();
    if (this.autoFaceGroup?.modelId === handleId) this.autoFaceGroup = null;
    if (this.sectionPresentation !== "clip") this.sectionDisplay.reset();
    if (this.hoveredSurface?.modelId === handleId) this.setHoveredSurface(null);
    this.selectedEdges.get(handleId)?.dispose();
    this.selectedEdges.delete(handleId);
    handle.edgeBuild?.abort.abort();
    this.cancelExplodeLayout(handle);
    this.viewport.remove(handle);
    this.animatedDepth.get(handleId)?.dispose();
    this.animatedDepth.delete(handleId);
    this.clippingGroup.remove(handle.root);
    disposeAppearance(handle.appearance);
    disposeObject(handle.root);
    if (handle.edges !== null) {
      this.modelEdges.remove(handle.edges);
      disposeObject(handle.edges);
    }
    this.models.splice(index, 1);
    this.updatePickModels();

    this.selection.remove(handleId);
    this.store.remove(handleId);
    this.applySection();
  }

  setActive(handleId: string): void {
    if (this.store.activate(handleId)) {
      this.navigation.interrupt();
      this.applySection();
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
    this.syncSelectedEdge(handle);
  }

  isVisible(handleId: string): boolean {
    const handle = this.find(handleId);
    return handle !== null && handle.root.visible;
  }

  private updatePickModels(): void {
    this.picker.setModels(this.models);
  }

  /** A change the cached id buffer cannot survive: visibility, section planes, part transforms. */
  private invalidatePick(): void {
    this.sectionRevision++;
    this.picker.invalidate();
  }

  private find(handleId: string): ModelHandle | null {
    return this.models.find((model) => model.id === handleId) ?? null;
  }

  /** Initial assembled bounds and physical statistics, independent of explode offsets. */
  private recomputeBounds(handle: ModelHandle): void {
    const box = new THREE.Box3().setFromObject(handle.root);
    if (box.isEmpty()) {
      handle.box = new THREE.Box3();
      return;
    }
    handle.box = box;
    let vertices = 0;
    let triangles = 0;
    if (["step", "iges", "brep", "vtp"].includes(handle.format)) {
      ({ vertices, triangles } = surfaceCounts(handle.data));
    } else {
      handle.root.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh !== true) {
          return;
        }
        const position = mesh.geometry.getAttribute("position");
        const index = mesh.geometry.getIndex();
        vertices += position.count;
        triangles += index === null ? Math.floor(position.count / 3) : Math.floor(index.count / 3);
      });
    }
    handle.stats.vertices = vertices;
    handle.stats.triangles = triangles;
    handle.stats.size = box.getSize(new THREE.Vector3());
  }

  get pickMode(): PickMode {
    return this.selection.mode;
  }

  setPickMode(mode: PickMode): void {
    if (this.selection.mode === mode) return;
    this.selection.setMode(mode);
    this.invalidatePick();
  }

  selectPart(index: number | null, extend = false): void {
    const handle = this.active;
    if (!handle || (index !== null && !handle.parts[index])) return;
    if (extend) {
      if (index !== null) this.togglePartSelection([index]);
    } else this.selection.select(handle.id, index === null ? null : { partIndex: index, face: null, edge: null });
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
    else this.selection.select(model.id, { partIndex: hit.partIndex, face: hit.face, edge: hit.edge });
  }

  togglePartSelection(indices: readonly number[]): void {
    const handle = this.active;
    if (!handle) return;
    const valid = indices.filter(index => handle.parts[index]);
    if (valid.length) this.selection.setParts(handle.id, valid, "toggle");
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
    this.selection.setParts(handle.id, parts, region.mode);
    return parts;
  }

  /** @entry Find the visible scene's part surfaces under a pointer from front to back. */
  partsAt(clientX: number, clientY: number) {
    const sources = this.models.flatMap(model => model.root.visible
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
    this.selection.hover(hit && { modelId: hit.modelId, partIndex: hit.partIndex, edge: hit.edge, face: hit.face });
  }

  private syncHoveredEdge(): void {
    const hovered = this.hoveredSurface;
    const edge = hovered?.edge ?? null;
    const selected = hovered === null ? null : this.find(hovered.modelId)?.selectedEdge ?? null;
    this.hoveredEdge.set(sameEdge(edge, selected) ? null : edge, this.displayStyle === "edges", this.edgeWidth);
  }

  private syncSelectedEdge(handle: ModelHandle): void {
    const edge = handle.selectedEdge;
    let overlay = this.selectedEdges.get(handle.id);
    if (edge !== null && overlay === undefined) {
      overlay = new EdgeHighlight(this.clippingGroup, SELECTED_EDGE_COLOR, 4);
      this.selectedEdges.set(handle.id, overlay);
    }
    overlay?.set(edge, this.displayStyle === "edges" &&
      handle.root.visible && edge?.line.visible === true, this.edgeWidth);
  }

  /** @entry Change the active model's material without changing its display mode. */
  setActiveMaterial(preset: MaterialPreset): void {
    const handle = this.active;
    if (handle === null) return;
    setMaterialPreset(handle.appearance, preset, this.lighting.surfaceColor);
    this.updateAppearance(handle);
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
    this.syncSelectedEdge(handle);
    this.syncHoveredEdge();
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
    if (this.models.length === 0) return null;
    this.syncDepthRange();
    if (this.sectionPresentation !== "fill" || !this.sectionDisplay.root.visible) return this.picker.pick(clientX, clientY, options);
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
    if (!this.models.length) return;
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
    return point.z >= -1 && point.z <= 1 ? point : null;
  }

  setPartVisible(index: number, visible: boolean): void {
    const handle = this.active;
    if (!handle?.parts[index]) return;
    this.changePartVisibility(handle, [index], visible);
  }

  /** @entry Toggle one source occurrence and its descendants, including parts still streaming. */
  setAssemblyVisible(path: readonly number[], visible: boolean): void {
    const handle = this.active;
    if (!handle || !path.length) return;
    const indices: number[] = [];
    for (const [i, part] of handle.data.parts.entries()) if (inAssembly(part, path)) indices.push(i);
    if (!indices.length) return;
    this.changePartVisibility(handle, indices, visible);
    if (handle.loading) {
      const key = "/" + path.join("/");
      const rules = this.importVisibility.get(handle) ?? new Map<string, boolean>();
      for (const child of rules.keys()) if (child.startsWith(key + "/")) rules.delete(child);
      rules.set(key, visible);
      this.importVisibility.set(handle, rules);
    }
  }

  private changePartVisibility(handle: ModelHandle, indices: readonly number[], visible: boolean): void {
    if (visible && !handle.root.visible) {
      for (const part of handle.parts) part.mesh.visible = false;
      if (handle.loading) this.importVisibility.set(handle, new Map([["", false]]));
      this.setVisible(handle.id, true);
    }
    for (const index of indices) handle.parts[index].mesh.visible = visible;
    if (!visible) this.setHoveredSurface(null);
    this.invalidate();
    this.invalidatePick();
    this.syncEdgeVisibility(handle);
  }

  isolatePart(index: number): void {
    const handle = this.active;
    if (!handle?.parts[index]) return;
    this.isolateParts(handle, new Set([index]));
    this.selectPart(index);
  }

  /** @entry Apply bulk display actions to the active model's selection. */
  hideSelectedParts(): void {
    const handle = this.active;
    if (handle?.selectedParts.size) this.changePartVisibility(handle, [...handle.selectedParts], false);
  }

  isolateSelectedParts(): void {
    const handle = this.active;
    if (handle?.selectedParts.size) this.isolateParts(handle, handle.selectedParts);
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
    this.syncEdgeVisibility(handle);
    this.invalidatePick();
    if (handle.appearance.ghosted.size) this.prepareGhostTopology(handle);
  }

  private isolateParts(handle: ModelHandle, indices: ReadonlySet<number>): void {
    if (handle.loading) this.importVisibility.set(handle, new Map([["", false]]));
    this.setHoveredSurface(null);
    this.setVisible(handle.id, true);
    handle.parts.forEach((part, partIndex) => { part.mesh.visible = indices.has(partIndex); });
    this.invalidate();
    this.invalidatePick();
    this.syncEdgeVisibility(handle);
  }

  showAllParts(): void {
    const handle = this.active;
    if (!handle) return;
    this.showModelParts(handle);
  }

  /** @entry Restore every model and part in the scene. */
  showAllModels(): void {
    for (const handle of this.models) this.showModelParts(handle);
  }

  private showModelParts(handle: ModelHandle): void {
    this.importVisibility.delete(handle);
    this.setVisible(handle.id, true);
    for (const part of handle.parts) part.mesh.visible = true;
    this.invalidate();
    this.invalidatePick();
    this.syncEdgeVisibility(handle);
  }

  private syncEdgeVisibility(handle: ModelHandle): void {
    if (!handle.edges) return;
    const visibleMatrices = new Set(handle.appearance.surfaces.filter(({ mesh }) => {
      for (let node: THREE.Object3D | null = mesh; node && node !== handle.root; node = node.parent) {
        if (!node.visible) return false;
      }
      return mesh.visible && !handle.appearance.ghosted.has(mesh);
    }).map(({ mesh }) => mesh.matrixWorld));
    for (const line of handle.edges.children) line.visible = visibleMatrices.has(line.matrix);
    this.syncSelectedEdge(handle);
  }

  // ---------------------------------------------------------------- display style

  get hasCadEdges(): boolean { return this.models.some(model => model.hasCadEdges); }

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
    for (const handle of this.models) {
      this.updateAppearance(handle);
      if (style !== "edges") {
        handle.edgeBuild?.abort.abort();
        if (handle.edges !== null) {
          handle.edges.visible = false;
        }
      }
    }
    if (style !== "edges") return;
    for (const handle of [...this.models]) {
      if (this.displayStyle !== "edges") break;
      if (!this.models.includes(handle)) continue;
      await this.ensureEdges(handle, onEdgeProgress);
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
  /** Edge width in CSS pixels; the slider in the sidebar owns this. */
  private edgeWidth = DEFAULT_EDGE_WIDTH;

  edgeAngle(): number {
    return this.currentEdgeAngle;
  }

  /** @entry Change the line width on every existing edge set without rebuilding geometry. */
  setEdgeWidth(width: number): void {
    const next = THREE.MathUtils.clamp(width, 1, 4);
    if (next === this.edgeWidth) return;
    this.edgeWidth = next;
    this.syncHoveredEdge();
    for (const handle of this.models) {
      for (const line of handle.edges?.children ?? []) {
        const material = (line as THREE.Mesh).material;
        if (material instanceof THREE.Line2NodeMaterial) material.linewidth = next;
      }
      this.syncSelectedEdge(handle);
    }
    this.invalidate();
  }

  private async ensureEdges(handle: ModelHandle, onProgress?: EdgeProgress): Promise<void> {
    if (handle.loading || !handle.hasCadEdges || handle.edges !== null) return;
    if (handle.edgeBuild && !handle.edgeBuild.abort.signal.aborted) return handle.edgeBuild.promise;
    const abort = new AbortController();
    const promise = createEdges(handle.root, {
      width: this.edgeWidth, signal: abort.signal, onProgress
    }).then(({ group, packed }) => {
      if (abort.signal.aborted || !this.models.includes(handle)) { disposeObject(group); return; }
      if (!group.children.length) {
        handle.hasCadEdges = false;
        return;
      }
      group.name = `${handle.name}-edges`;
      group.visible = handle.root.visible && this.displayStyle === "edges";
      handle.edges = group;
      this.modelEdges.add(group);
      if (packed) this.viewport.attachEdgeBatch(handle, group, packed);
      this.syncEdgeVisibility(handle);
      this.invalidatePick();
      if (handle.appearance.ghosted.size) {
        handle.appearance.applied = null;
        this.updateAppearance(handle);
      }
      this.invalidate();
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) throw error;
    }).finally(() => {
      if (handle.edgeBuild?.abort === abort) handle.edgeBuild = null;
    });
    handle.edgeBuild = { abort, promise };
    return promise;
  }

  private prepareGhostTopology(handle: ModelHandle): void {
    void this.ensureEdges(handle).catch(() => {
      // A failed optional topology check keeps the source material's sidedness.
    });
  }

  /** @entry Explode only the active model; physical dimensions remain assembled dimensions. */
  setExplode(ratio: number, animate = true): void {
    const handle = this.active;
    if (handle === null || handle.loading || handle.parts.length < 2 || !Number.isFinite(ratio)) return;
    this.requestExplode(handle, THREE.MathUtils.clamp(ratio, 0, MAX_EXPLODE), { animate, fit: true });
  }

  get explodePlanning(): boolean {
    const handle = this.active;
    return handle !== null && this.explodeJobs.has(handle);
  }

  private requestExplode(handle: ModelHandle, target: number | null, options: ExplodeOptions): void {
    handle.explodeTarget = target;
    if (!target) {
      this.cancelExplodeLayout(handle);
      this.moveExplode(handle, 0, options);
      return;
    }
    if (!["step", "iges", "brep"].includes(handle.format) || this.explodeLayouts.has(handle.parts)) {
      this.moveExplode(handle, target, options);
      return;
    }
    const pending = this.explodeJobs.get(handle);
    if (pending) { pending.options = options; return; }
    this.buildExplodeLayout(handle, options);
  }

  private buildExplodeLayout(handle: ModelHandle, options: ExplodeOptions): void {
    const parts = handle.parts;
    const input: ExplodeRequest = { parts: parts.map(part => part.bounds), assembly: boxBounds(handle.box) };
    if (input.parts.some(bounds => !bounds.every(Number.isFinite))) {
      this.explodeLayouts.add(parts);
      this.moveExplode(handle, handle.explodeTarget ?? 0, options);
      return;
    }
    if (parts.length < 64) {
      setExplodeOffsets(parts, planExplodeLayout(input.parts, input.assembly).offsets);
      this.explodeLayouts.add(parts);
      this.moveExplode(handle, handle.explodeTarget ?? 0, options);
      return;
    }
    let worker: Worker;
    try { worker = new Worker(new URL("../renderer/geometry/explode.worker.ts", import.meta.url), { type: "module" }); }
    catch { this.moveExplode(handle, handle.explodeTarget ?? 0, options); return; }
    const job: ExplodeJob = { worker, options };
    this.explodeJobs.set(handle, job);
    this.invalidate();
    const finish = (response?: ExplodeResponse) => {
      if (this.explodeJobs.get(handle) !== job) return;
      this.cancelExplodeLayout(handle);
      if (response?.ok) setExplodeOffsets(parts, response.layout.offsets);
      this.explodeLayouts.add(parts);
      this.moveExplode(handle, handle.explodeTarget ?? 0, job.options);
    };
    worker.onmessage = ({ data }: MessageEvent<ExplodeResponse>) => finish(data);
    worker.onerror = () => finish();
    worker.onmessageerror = () => finish();
    try { worker.postMessage(input); } catch { finish(); }
  }

  private cancelExplodeLayout(handle: ModelHandle): void {
    this.explodeJobs.get(handle)?.worker.terminate();
    this.explodeJobs.delete(handle);
  }

  private moveExplode(handle: ModelHandle, target: number, { animate, fit }: ExplodeOptions): void {
    const from = handle.explode;
    const animated = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    handle.explodeTransition = animated ? { from, started: performance.now() } : null;
    // Frame the destination, then restore the current pose before the next rendered frame.
    this.applyExplode(handle, target);
    if (fit && this.active === handle) this.fitToActive(animated);
    if (animated) this.applyExplode(handle, from);
  }

  private applyExplode(handle: ModelHandle, ratio: number): void {
    this.invalidate();
    this.invalidatePick();
    handle.explode = ratio;
    explodeParts(handle.parts, handle.explode);
    handle.box.setFromObject(handle.root);
    if (handle === this.active) this.applySection();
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
    return this.environmentOn;
  }

  setEnvironment(enabled: boolean): void {
    this.environmentOn = enabled;
    this.scene.environment = enabled ? this.environment : null;
    this.invalidate();
  }

  setController(kind: ControllerKind): void { this.navigation.setController(kind); }

  setSections(cuts: readonly SectionCut[]): void {
    this.setHoveredSurface(null);
    this.sectionCuts = cuts;
    this.applySection();
  }

  get sections(): readonly SectionCut[] { return this.sectionCuts; }

  get sectionMode(): SectionMode { return this.sectionPresentation; }
  get sectionStatus() { return this.sectionDisplay.status; }
  get sectionMeasurements() { return this.sectionDisplay.measurements; }

  sectionTravel(axis: SectionAxis | "face"): number {
    const box = this.active?.box;
    if (!box || box.isEmpty()) return 0;
    if (axis !== "face") return box.max[axis] - box.min[axis];
    const plane = this.clippingGroup.clippingPlanes[0];
    return this.faceSection?.enabled && plane ? sectionDepth(plane, box) : 0;
  }

  /** @entry Change the presentation of the active clipping planes. */
  setSectionMode(mode: SectionMode): void {
    if (this.sectionPresentation === mode) return;
    this.sectionPresentation = mode;
    this.invalidatePick();
    this.invalidate();
  }

  get faceSection(): FaceSection | null {
    return this.active ? this.faceSections.get(this.active) ?? null : null;
  }

  setFaceSection(section: FaceSection | null): void {
    const handle = this.active;
    if (!handle) return;
    if (section && handle.parts[section.part]) this.faceSections.set(handle, section);
    else this.faceSections.delete(handle);
    this.setHoveredSurface(null);
    this.applySection();
  }

  /** @entry Place a section on a CAD face and activate its owning model. */
  placeFaceSection(hit: SurfaceHit | null): boolean {
    if (!hit) return false;
    const model = this.find(hit.modelId);
    if (!model || model.loading || model.parts[hit.partIndex]?.mesh !== hit.mesh) return false;
    const section = faceSectionFromHit(hit);
    if (!section) return false;
    this.setActive(model.id);
    this.setFaceSection(section);
    return true;
  }

  private applySection(): void {
    this.invalidate();
    this.invalidatePick();
    const handle = this.active;
    if (handle === null || handle.box.isEmpty()) {
      this.clippingGroup.clippingPlanes = [];
      return;
    }
    const face = this.faceSection;
    const mesh = face && handle.parts[face.part]?.mesh;
    if (face?.enabled && mesh) {
      this.clippingGroup.clippingPlanes = [orientedSectionPlane(face, mesh, handle.box)];
      return;
    }
    this.clippingGroup.clippingPlanes = this.sectionCuts.map(({ axis, ratio, reversed }) => {
      const offset = THREE.MathUtils.lerp(handle.box.min[axis], handle.box.max[axis], ratio);
      const normal = new THREE.Vector3();
      normal[axis] = reversed ? 1 : -1;
      return new THREE.Plane(normal, -normal[axis] * offset);
    });
  }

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
      cuts: [...this.sectionCuts], faceSection: this.faceSection, sectionMode: this.sectionPresentation };
  }

  restoreInspectionSelection(indices: readonly number[]): void {
    const handle = this.active;
    if (handle && !handle.loading) this.selection.setParts(handle.id, indices.filter(index => handle.parts[index]));
  }

  restoreInspectionDisplay(display: InspectionDisplay): void {
    const handle = this.active;
    if (!handle || handle.loading) return;
    if (handle.explodeTarget !== display.explode || handle.explode !== (display.explode ?? 0) || handle.explodeTransition) {
      this.requestExplode(handle, display.explode, { animate: false, fit: false });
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
    this.syncEdgeVisibility(handle);
    if (ghosted.size) this.prepareGhostTopology(handle);
  }

  fitToActive(animate = false): void {
    const handle = this.active;
    if (handle && !handle.box.isEmpty()) this.navigation.fitBounds(handle.box, animate);
  }

  /** @entry Frame all visible geometry, without changing the active model. */
  fitToScene(): void {
    const bounds = new THREE.Box3();
    const box = new THREE.Box3();
    for (const model of this.models) {
      model.root.updateWorldMatrix(true, true);
      model.root.traverseVisible((object) => {
        if ((object as THREE.Mesh).isMesh) bounds.union(box.setFromObject(object));
      });
    }
    if (!bounds.isEmpty()) this.navigation.fitBounds(bounds, true);
  }

  setLightBackground(light: boolean): void {
    (this.scene.background as THREE.Color).setHex(light ? 0xc4cbd0 : 0x090d12);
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

  // ---------------------------------------------------------------- frame loop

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
    for (const model of this.models) {
      if (!model.root.visible) continue;
      const pose = this.animatedDepth.get(model.id);
      this.depthBounds.push(pose ? pose.update(model.root) : model.box);
    }
    if (this.grid.visible && this.grid.geometry.boundingBox) {
      this.depthBounds.push(this.gridBounds.copy(this.grid.geometry.boundingBox).translate(this.grid.position));
    }
    this.navigation.updateDepthRange(this.depthBounds);
  }

  private drawFrame(reduced: boolean, ratio: number): GraphicsFrame {
    this.syncDepthRange();
    this.pivotGizmo.sync(this.camera, this.renderer);
    this.sectionDisplay.sync({ revision: this.sectionRevision, mode: this.sectionPresentation,
      width: this.edgeWidth, planes: this.clippingGroup.clippingPlanes, models: this.models, activeId: this.active?.id ?? null });
    this.lighting.setDepthRange(this.camera.position.distanceTo(this.controls.target), this.navigation.viewRadius());
    return this.viewport.draw({ scene: this.scene, camera: this.camera,
      models: this.models, style: this.displayStyle, pixelRatio: ratio, reduced });
  }

  private updateAnimation(now: number): void {
    for (const handle of this.models) {
      const explosion = handle.explodeTransition;
      if (!explosion) continue;
      const t = Math.min((now - explosion.started) / 400, 1);
      this.applyExplode(handle, THREE.MathUtils.lerp(explosion.from, handle.explodeTarget!, t * t * (3 - 2 * t)));
      if (t === 1) handle.explodeTransition = null;
    }
    // Keep the press pose until the depth readback has resolved. Navigation input buffers its drag in the meantime.
    if (!this.pendingPivot || this.pendingPivot.aborted) this.navigation.update(now);
  }

  dispose(): void {
    this.gestures.abort();
    this.frameLoop.dispose();
    for (const bounds of this.animatedDepth.values()) bounds.dispose();
    this.animatedDepth.clear();
    this.viewport.dispose();
    this.sectionDisplay.dispose();
    this.onRender = null;
    this.environment.dispose();
    for (const handle of [...this.models]) this.removeModel(handle.id);
    this.hoveredEdge.dispose();
    this.picker.dispose();
    this.pivotGizmo.dispose();
    disposeObject(this.grid);
    this.navigation.dispose();
    this.renderer.dispose();
  }
}
