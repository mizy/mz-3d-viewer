import type { CadFaceSpan } from "../../data";

export type PickMode = "face" | "body";
type PartTarget<Edge> = { partIndex: number; face: CadFaceSpan | null; edge: Edge | null };
type Target<Edge> = PartTarget<Edge> & { modelId: string };
type ModelSelection<Edge> = { current: PartTarget<Edge> | null; parts: ReadonlySet<number> };

/** Interaction state uses model/part IDs. The renderer supplies edge equality and redraws affected models. */
export class SceneSelection<Edge> {
  private readonly models = new Map<string, ModelSelection<Edge>>();
  mode: PickMode = "face";
  hovered: Target<Edge> | null = null;

  private readonly sameEdge: (a: Edge | null, b: Edge | null) => boolean;
  private readonly changed: (id: string) => void;
  private readonly hoverChanged: (id: string) => void;

  constructor(sameEdge: (a: Edge | null, b: Edge | null) => boolean,
    changed: (id: string) => void, hoverChanged: (id: string) => void = changed) {
    this.sameEdge = sameEdge;
    this.changed = changed;
    this.hoverChanged = hoverChanged;
  }

  register(id: string) {
    const state: ModelSelection<Edge> = { current: null, parts: new Set() };
    this.models.set(id, state);
    return state;
  }

  remove(id: string): void {
    if (this.hovered?.modelId === id) this.hover(null);
    this.models.delete(id);
  }

  private normalize<T extends PartTarget<Edge>>(target: T): T {
    return this.mode === "body" ? { ...target, face: null, edge: null } : target;
  }

  private equal(a: PartTarget<Edge> | null, b: PartTarget<Edge> | null): boolean {
    return a?.partIndex === b?.partIndex && a?.face?.start === b?.face?.start &&
      a?.face?.count === b?.face?.count && this.sameEdge(a?.edge ?? null, b?.edge ?? null);
  }

  select(id: string, target: PartTarget<Edge> | null): void {
    const state = this.models.get(id);
    if (!state) return;
    const next = target ? this.normalize(target) : null;
    if (this.equal(state.current, next) && state.parts.size === (next ? 1 : 0)) return;
    state.current = next;
    state.parts = new Set(next ? [next.partIndex] : []);
    this.changed(id);
  }

  setParts(id: string, indices: readonly number[], mode: "replace" | "toggle" | "add" | "invert" = "replace"): void {
    const state = this.models.get(id);
    if (!state) return;
    const next = new Set(mode !== "replace" ? state.parts : []);
    const remove = mode === "toggle" && indices.every(index => next.has(index));
    for (const index of indices) {
      if (remove || (mode === "invert" && next.has(index))) next.delete(index);
      else {
        next.delete(index);
        next.add(index);
      }
    }
    const last = [...next].at(-1);
    state.current = last === undefined ? null : { partIndex: last, face: null, edge: null };
    state.parts = next;
    this.changed(id);
  }

  hover(target: Target<Edge> | null): void {
    const next = target && this.models.has(target.modelId) ? this.normalize(target) : null;
    const prev = this.hovered;
    if (prev?.modelId === next?.modelId && this.equal(prev, next)) return;
    this.hovered = next;
    if (prev && prev.modelId !== next?.modelId) this.hoverChanged(prev.modelId);
    if (next) this.hoverChanged(next.modelId);
  }

  setMode(mode: PickMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.hover(null);
    for (const id of this.models.keys()) this.select(id, null);
  }
}
