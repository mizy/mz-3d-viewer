import type { SurfaceDataset } from "./dataset";

/** CPU lifetime and IDs. Render resources are owned separately by the scene adapter. */
export class ModelStore {
  private readonly datasets = new Map<string, SurfaceDataset>();
  private next = 1;
  activeId: string | null = null;

  add(data: SurfaceDataset): string {
    const id = `model-${this.next++}`;
    this.datasets.set(id, data);
    return id;
  }

  get active(): SurfaceDataset | undefined {
    return this.activeId === null ? undefined : this.datasets.get(this.activeId);
  }

  activate(id: string): boolean {
    if (!this.datasets.has(id)) return false;
    this.activeId = id;
    return true;
  }

  remove(id: string): void {
    if (this.activeId === id) {
      const ids = [...this.datasets.keys()];
      this.activeId = ids[ids.indexOf(id) - 1] ?? ids[1] ?? null;
    }
    this.datasets.delete(id);
  }
}
