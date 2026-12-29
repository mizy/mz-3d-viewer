import type {
  DisplayStyle,
  GraphicsMode, Reconstruction,
  MaterialPreset,
  PickOptions,
  SurfaceHit,
  TransparencyMode
} from "../renderer";
import type {
  FaceSection,
  MeasurementUnit,
  SectionCut,
  SectionMode
} from "../data";
import type {
  CameraView,
  ControllerKind,
  PickMode,
  Projection,
  RegionGesture,
  StandardView,
  SurfaceAnchor,
  ViewDirection
} from "../interaction";
import type { ParsedModel } from "../loaders";
import type { EdgeProgress } from "./modelEdges";
import type { ModelHandle } from "./modelHandle";
import type { ModelLoader } from "./modelLoader";
import type { ScenePreset } from "./scenePreset";
import type { SectionController } from "./sectionController";
import type { Stage } from "./stage";

export type ModelsApi = Readonly<{
  load: ModelLoader["load"];
  cancel: ModelLoader["cancel"];
  readonly list: readonly ModelHandle[];
  readonly active: ModelHandle | null;
  add(parsed: ParsedModel, name: string, loading?: boolean): ModelHandle;
  remove(id: string): void;
  activate(id: string): void;
  clear(): void;
  setVisible(id: string, visible: boolean): void;
  isVisible(id: string): boolean;
  setUnit(id: string, unit: MeasurementUnit): void;
  setBytes(id: string, bytes: number): void;
}>;

export type PartsApi = Readonly<{
  select(index: number | null, extend?: boolean): void;
  toggle(indices: readonly number[]): void;
  setVisible(index: number, visible: boolean): void;
  hide(index: number): void;
  show(index: number): void;
  isolate(index: number): void;
  hideSelected(): void;
  isolateSelected(): void;
  ghostSelected(): void;
  showAll(): void;
  showAllActive(): void;
  setAssemblyVisible(path: readonly number[], visible: boolean): void;
  fit(index: number): void;
}>;

export type MaterialsApi = Readonly<{
  apply(preset: MaterialPreset): void;
  get displayStyle(): DisplayStyle;
  setDisplayStyle(style: DisplayStyle, onProgress?: EdgeProgress): Promise<void>;
  setEdgeWidth(width: number): void;
}>;

export type SectionsApi = Readonly<{
  get cuts(): readonly SectionCut[];
  set(cuts: readonly SectionCut[]): void;
  clear(): void;
  get mode(): SectionMode;
  setMode(mode: SectionMode): void;
  get face(): FaceSection | null;
  setFace(section: FaceSection | null): void;
  place(hit: Parameters<Stage["placeFaceSection"]>[0]): boolean;
  travel(axis: Parameters<Stage["sectionTravel"]>[0]): number;
}>;

export type ViewApi = Readonly<{
  fit(animate?: boolean): void;
  fitScene(): void;
  fitPart(index: number): void;
  goTo(view: StandardView, animate?: boolean): void;
  pointAt(direction: ViewDirection, animate?: boolean): void;
  get projection(): Projection;
  setProjection(projection: Projection): void;
  capture(): CameraView;
  restore(view: CameraView): void;
  rotate(horizontal: number, vertical: number): void;
  setController(kind: ControllerKind): void;
  setGridVisible(visible: boolean): void;
  setGraphicsMode(mode: GraphicsMode): void;
  setReconstruction(mode: Reconstruction): void;
  setEnvironment(enabled: boolean): void;
  setLightBackground(light: boolean): void;
  setScenePreset(preset: ScenePreset): void;
  setTransparencyMode(mode: TransparencyMode): void;
  get orthographicUnitsPerPixel(): number | null;
}>;

export type SelectionApi = Readonly<{
  select(index: number | null, extend?: boolean): void;
  selectHit(hit: Parameters<Stage["selectHit"]>[0], extend?: boolean): void;
  hover(hit: SurfaceHit | null): void;
  pick(clientX: number, clientY: number, options?: PickOptions): Promise<SurfaceHit | null>;
  partsAt(clientX: number, clientY: number): ReturnType<Stage["partsAt"]>;
  locateAnchor(anchor: SurfaceAnchor): ReturnType<Stage["locateAnchor"]>;
  selectRegion(region: RegionGesture): number[];
  restore(indices: readonly number[]): void;
  previewFaceGroup(partIndex: number, indices: readonly number[]): void;
  clear(): void;
  get mode(): PickMode;
  setMode(mode: PickMode): void;
}>;

export type StageApis = Readonly<{
  models: ModelsApi;
  parts: PartsApi;
  materials: MaterialsApi;
  sections: SectionsApi;
  view: ViewApi;
  selection: SelectionApi;
}>;

/** Grouped entry points over the flat Stage methods. The flat methods stay for existing callers. */
export function createStageApis(stage: Stage, loader: ModelLoader, clipping: SectionController): StageApis {
  return {
    models: {
      load: loader.load, cancel: loader.cancel,
      get list() { return stage.modelList; },
      get active() { return stage.active; },
      add: (parsed, name, loading) => stage.addModel(parsed, name, loading),
      remove: id => stage.removeModel(id),
      activate: id => stage.setActive(id),
      clear: () => {
        loader.cancel();
        for (const handle of [...stage.modelList]) stage.removeModel(handle.id);
      },
      setVisible: (id, visible) => stage.commands.modelVisible(id, visible),
      isVisible: id => stage.isVisible(id),
      setUnit: (id, unit) => stage.commands.unit(id, unit),
      setBytes: (id, bytes) => stage.setBytes(id, bytes)
    },
    parts: {
      select: (index, extend) => stage.selectPart(index, extend),
      toggle: indices => stage.togglePartSelection(indices),
      setVisible: (index, visible) => stage.commands.visibility(() => stage.setPartVisible(index, visible)),
      hide: index => stage.commands.visibility(() => stage.setPartVisible(index, false)),
      show: index => stage.commands.visibility(() => stage.setPartVisible(index, true)),
      isolate: index => stage.commands.visibility(() => stage.isolatePart(index)),
      hideSelected: () => stage.commands.visibility(() => stage.hideSelectedParts()),
      isolateSelected: () => stage.commands.visibility(() => stage.isolateSelectedParts()),
      ghostSelected: () => stage.commands.visibility(() => stage.toggleSelectedGhost()),
      showAll: () => stage.commands.visibility(() => stage.showAllModels(), true),
      showAllActive: () => stage.commands.visibility(() => stage.showAllParts()),
      setAssemblyVisible: (path, visible) => stage.commands.visibility(() => stage.setAssemblyVisible(path, visible)),
      fit: index => stage.fitToPart(index)
    },
    materials: {
      apply: preset => stage.commands.material(preset),
      get displayStyle() { return stage.style; },
      setDisplayStyle: (style, onProgress) => stage.setDisplayStyle(style, onProgress),
      setEdgeWidth: width => stage.setEdgeWidth(width)
    },
    sections: {
      get cuts() { return stage.sections; },
      set: cuts => stage.commands.section(() => stage.setSections(cuts)),
      clear: () => stage.commands.section(() => { stage.setFaceSection(null); stage.setSections([]); }),
      get mode() { return stage.sectionMode; },
      setMode: mode => stage.commands.section(() => stage.setSectionMode(mode)),
      get face() { return stage.faceSection; },
      setFace: section => stage.commands.section(() => stage.setFaceSection(section)),
      place: hit => clipping.placeFaceSection(hit, face => stage.commands.section(() => {
        stage.setFaceSection(face);
        stage.setSections([]);
      })),
      travel: axis => stage.sectionTravel(axis)
    },
    view: {
      fit: animate => stage.fitToActive(animate),
      fitScene: () => stage.fitToScene(),
      fitPart: index => stage.fitToPart(index),
      goTo: (view, animate) => stage.setStandardView(view, animate),
      pointAt: (direction, animate) => stage.setViewDirection(direction, animate),
      get projection() { return stage.projectionKind; },
      setProjection: projection => stage.setProjection(projection),
      capture: () => stage.captureCameraView(),
      restore: view => stage.restoreCameraView(view),
      rotate: (horizontal, vertical) => stage.rotateView(horizontal, vertical),
      setController: kind => stage.setController(kind),
      setGridVisible: visible => stage.setGridVisible(visible),
      setGraphicsMode: mode => stage.setGraphicsMode(mode),
      setReconstruction: mode => { stage.reconstruction = mode; },
      setEnvironment: enabled => stage.setEnvironment(enabled),
      setLightBackground: light => stage.setLightBackground(light),
      setScenePreset: preset => stage.setScenePreset(preset),
      setTransparencyMode: mode => stage.setTransparencyMode(mode),
      get orthographicUnitsPerPixel() { return stage.orthographicUnitsPerPixel; }
    },
    selection: {
      select: (index, extend) => stage.selectPart(index, extend),
      selectHit: (hit, extend) => stage.selectHit(hit, extend),
      hover: hit => stage.setHoveredSurface(hit),
      pick: (x, y, options) => stage.pick(x, y, options),
      partsAt: (x, y) => stage.partsAt(x, y),
      locateAnchor: anchor => stage.locateAnchor(anchor),
      selectRegion: region => stage.selectRegion(region),
      restore: indices => stage.restoreInspectionSelection(indices),
      previewFaceGroup: (partIndex, indices) => stage.showAutoFaceGroup(partIndex, indices),
      clear: () => stage.selectPart(null),
      get mode() { return stage.pickMode ?? "face"; },
      setMode: mode => stage.setPickMode(mode)
    }
  };
}
