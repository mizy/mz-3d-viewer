import type { CadFaceSpan } from "../../data/arrays/cadFaces";

export type PickMode = "face" | "body";
type PartTarget<Edge> = { partIndex: number; face: CadFaceSpan | null; edge: Edge | null };
type Target<Edge> = PartTarget<Edge> & { modelId: string };

/** Interaction state uses model/part IDs. The renderer supplies edge equality and redraws affected models. */
export class SceneSelection<Edge> {
  private readonly models = new Map<string, { current: PartTarget<Edge> | null }>();
  mode: PickMode = "face";
  hovered: Target<Edge> | null = null;

  constructor(private readonly sameEdge: (a: Edge | null, b: Edge | null) => boolean,
    private readonly changed: (id: string) => void) {}

  register(id: string) {
    const state: { current: PartTarget<Edge> | null } = { current: null };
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
    if (this.equal(state.current, next)) return;
    state.current = next;
    this.changed(id);
  }

  hover(target: Target<Edge> | null): void {
    const next = target && this.models.has(target.modelId) ? this.normalize(target) : null;
    const prev = this.hovered;
    if (prev?.modelId === next?.modelId && this.equal(prev, next)) return;
    this.hovered = next;
    if (prev && prev.modelId !== next?.modelId) this.changed(prev.modelId);
    if (next) this.changed(next.modelId);
  }

  setMode(mode: PickMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.hover(null);
    for (const id of this.models.keys()) this.select(id, null);
  }
}
