import type { Object3D } from "three/webgpu";
import type { CadBatchBuffers } from "../../data/arrays/surface";

const batchesByRoot = new WeakMap<Object3D, readonly CadBatchBuffers[]>();

export function registerCadBatches(root: Object3D, batches: readonly CadBatchBuffers[]): void {
  if (batches.length > 0) batchesByRoot.set(root, batches);
}

/** The stage takes the packed indices once it owns the model. */
export function takeCadBatches(root: Object3D): readonly CadBatchBuffers[] {
  const batches = batchesByRoot.get(root);
  batchesByRoot.delete(root);
  return batches ?? [];
}
