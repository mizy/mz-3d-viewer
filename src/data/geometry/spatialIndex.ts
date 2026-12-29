import type { Bounds } from "../arrays/surface";

type Node<K> = { bounds: Bounds; key?: K };

/** A binary bounding volume hierarchy over source-ordered pages. Change one leaf and refit its ancestors. */
export class SpatialIndex<K extends object> {
  private readonly leaves = new Map<K, number>();
  private readonly free: number[] = [];
  private tree: (Node<K> | undefined)[] = new Array(2);

  get size() { return this.leaves.size; }

  set(key: K, bounds: Bounds) {
    if (!bounds || bounds.length !== 6 || !bounds.every(Number.isFinite) ||
        bounds[0] > bounds[3] || bounds[1] > bounds[4] || bounds[2] > bounds[5]) throw new RangeError("Invalid bounds");
    const slot = this.leaves.get(key) ?? this.free.pop() ?? this.leaves.size;
    if (slot === this.tree.length / 2) this.grow();
    this.leaves.set(key, slot);
    const i = this.tree.length / 2 + slot;
    this.tree[i] = { key, bounds };
    this.refit(i);
  }

  delete(key: K) {
    const slot = this.leaves.get(key);
    if (slot === undefined) return;
    this.leaves.delete(key);
    this.free.push(slot);
    const i = this.tree.length / 2 + slot;
    this.tree[i] = undefined;
    this.refit(i);
    if (!this.size) { this.free.length = 0; this.tree = new Array(2); }
  }

  /** @entry Early-out whole subtrees, including for orthographic and reversed-depth projections. */
  query(intersects: (bounds: Bounds) => boolean, visit: (key: K) => void) {
    const walk = (i: number) => {
      const node = this.tree[i];
      if (!node || !intersects(node.bounds)) return;
      if (node.key) visit(node.key);
      else { walk(2 * i); walk(2 * i + 1); }
    };
    walk(1);
  }

  private grow() {
    const old = this.tree;
    this.tree = new Array(old.length * 2);
    for (let i = 0; i < old.length / 2; i++) this.tree[old.length + i] = old[old.length / 2 + i];
    for (let i = old.length - 1; i; i--) this.merge(i);
  }

  private refit(i: number) {
    while (i > 1) this.merge(i = Math.floor(i / 2));
  }

  private merge(i: number) {
    const a = this.tree[2 * i]?.bounds, b = this.tree[2 * i + 1]?.bounds;
    if (!a || !b) this.tree[i] = a || b ? { bounds: (a ?? b)! } : undefined;
    else this.tree[i] = { bounds: [
      Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]),
      Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5])
    ] };
  }
}
