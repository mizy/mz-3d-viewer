import type { MeasurementUnit, InspectionView } from "../data";
import type { MaterialPreset } from "../renderer";
import type { Stage } from "./stage";
import { History } from "./commands";
import { captureVisibility } from "./modelVisibility";
import { captureInspectionView, restoreInspectionView } from "./inspectionView";

function captureSection(stage: Stage) {
  return structuredClone({ cuts: stage.sections, mode: stage.sectionMode, face: stage.faceSection });
}

/** @entry Model edits store stable IDs and value snapshots. Camera motion and hover stay transient. */
export class StageCommands extends History {
  constructor(private readonly stage: Stage) { super(); }

  material(preset: MaterialPreset): void {
    const handle = this.stage.active;
    if (!handle || handle.appearance.preset === preset) return;
    const { id } = handle;
    const previous = handle.appearance.preset;
    this.execute({ label: "材质", modelIds: [id],
      run: () => this.stage.setMaterialPreset(id, preset),
      undo: () => this.stage.setMaterialPreset(id, previous) });
  }

  unit(id: string, unit: MeasurementUnit): void {
    const previous = this.stage.modelList.find(model => model.id === id)?.sourceUnit;
    if (!previous || previous.manualUnit === unit || (previous.mmPerUnit !== null && !previous.manualUnit)) return;
    this.execute({ label: "源单位", modelIds: [id],
      run: () => this.stage.setSourceUnit(id, unit),
      undo: () => this.stage.applySourceUnit(id, previous) });
  }

  modelVisible(id: string, visible: boolean): void {
    const previous = this.stage.isVisible(id);
    if (previous === visible || !this.stage.modelList.some(model => model.id === id)) return;
    this.execute({ label: "模型显隐", modelIds: [id],
      run: () => this.stage.setVisible(id, visible),
      undo: () => this.stage.setVisible(id, previous) });
  }

  /** Capture the affected models once, including implicit root changes during isolation. */
  visibility(action: () => void, all = false): void {
    const models = this.stage.modelList.filter(model => !model.loading && (all || model === this.stage.active));
    const before = models.map(captureVisibility);
    action();
    const changes = models.flatMap((model, i) => {
      const after = captureVisibility(model);
      return after.some((value, j) => before[i][j] !== value)
        ? [{ id: model.id, before: before[i], after }] : [];
    });
    if (!changes.length) return;
    const apply = (key: "before" | "after") => {
      for (const change of changes) this.stage.applyVisibility(change.id, change[key]);
    };
    this.record({ label: "部件显示", modelIds: changes.map(change => change.id),
      run: () => apply("after"), undo: () => apply("before") });
  }

  private editingSection = false;

  // A composite UI edit may call several grouped setters. Store only the outer snapshot.
  section<T>(action: () => T, gesture?: object): T {
    if (this.editingSection) return action();
    const stage = this.stage;
    const id = stage.active?.id;
    const before = captureSection(stage);
    this.editingSection = true;
    let result: T;
    try { result = action(); } finally { this.editingSection = false; }
    const after = captureSection(stage);
    if (!id || id !== stage.active?.id || JSON.stringify(before) === JSON.stringify(after)) return result;
    const apply = (state: typeof before) => {
      if (stage.active?.id !== id) stage.setActive(id);
      stage.setSectionMode(state.mode);
      stage.setFaceSection(state.face);
      stage.setSections(state.cuts);
    };
    this.record({ label: "剖切", modelIds: [id], run: () => apply(after), undo: () => apply(before) }, gesture);
    return result;
  }

  explode(ratio: number, gesture?: object): void {
    const model = this.stage.active;
    if (!model || model.loading) return;
    const { id, explodeTarget: before } = model;
    this.stage.setExplode(ratio);
    const after = model.explodeTarget;
    if (after === before) return;
    this.record({ label: "爆炸图", modelIds: [id],
      run: () => this.stage.restoreExplode(id, after),
      undo: () => this.stage.restoreExplode(id, before) }, gesture);
  }

  recall(view: InspectionView): void {
    const stage = this.stage;
    const id = stage.active?.id;
    const before = captureInspectionView(stage);
    if (!id || !before) return;
    const apply = (value: InspectionView) => {
      if (stage.active?.id !== id) stage.setActive(id);
      restoreInspectionView(stage, value);
    };
    this.execute({ label: "检查视图", modelIds: [id], run: () => apply(view), undo: () => apply(before) });
  }
}
