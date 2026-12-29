import { inAssembly } from "../data";
import * as THREE from "three/webgpu";
import type { ModelHandle } from "./modelHandle";

/** Root first, then part visibility by stable source index. No GPU objects enter history. */
export function captureVisibility(handle: ModelHandle): Uint8Array {
  const state = new Uint8Array(handle.parts.length + 1);
  state[0] = Number(handle.root.visible);
  handle.parts.forEach(({ mesh }, i) => { state[i + 1] = Number(mesh.visible) | (handle.appearance.ghosted.has(mesh) ? 2 : 0); });
  return state;
}

/** Streaming occurrences inherit the closest explicit ancestor rule. */
export class ModelVisibility {
  private readonly rules = new WeakMap<ModelHandle, Map<string, boolean>>();

  constructor(private readonly changed: (handle: ModelHandle, clearHover: boolean) => void) {}

  append(handle: ModelHandle, mesh: THREE.Mesh, offset: number): void {
    const rules = this.rules.get(handle);
    if (!rules) return;
    let key = "";
    mesh.visible = rules.get(key) ?? true;
    for (const entry of handle.data.parts[handle.parts.length + offset]?.assemblyPath ?? []) {
      key += "/" + entry.id;
      mesh.visible = rules.get(key) ?? mesh.visible;
    }
  }

  finish(handle: ModelHandle): void { this.rules.delete(handle); }

  assembly(handle: ModelHandle, path: readonly number[], visible: boolean): void {
    if (!path.length) return;
    const indices: number[] = [];
    for (const [i, part] of handle.data.parts.entries()) if (inAssembly(part, path)) indices.push(i);
    if (!indices.length) return;
    this.change(handle, indices, visible);
    if (!handle.loading) return;
    const key = "/" + path.join("/");
    const rules = this.rules.get(handle) ?? new Map<string, boolean>();
    for (const child of rules.keys()) if (child.startsWith(key + "/")) rules.delete(child);
    rules.set(key, visible);
    this.rules.set(handle, rules);
  }

  change(handle: ModelHandle, indices: readonly number[], visible: boolean): void {
    if (visible && !handle.root.visible) {
      for (const part of handle.parts) part.mesh.visible = false;
      if (handle.loading) this.rules.set(handle, new Map([["", false]]));
      handle.root.visible = true;
    }
    for (const index of indices) handle.parts[index].mesh.visible = visible;
    this.changed(handle, !visible);
  }

  isolate(handle: ModelHandle, indices: ReadonlySet<number>): void {
    if (handle.loading) this.rules.set(handle, new Map([["", false]]));
    handle.root.visible = true;
    handle.parts.forEach((part, i) => { part.mesh.visible = indices.has(i); });
    this.changed(handle, true);
  }

  showAll(handle: ModelHandle): void {
    this.finish(handle);
    handle.root.visible = true;
    for (const part of handle.parts) part.mesh.visible = true;
    this.changed(handle, false);
  }

  restore(handle: ModelHandle, state: Uint8Array): void {
    if (state.length !== handle.parts.length + 1) return;
    handle.root.visible = Boolean(state[0]);
    handle.appearance.ghosted.clear();
    handle.parts.forEach(({ mesh }, i) => {
      mesh.visible = Boolean(state[i + 1] & 1);
      if (state[i + 1] & 2) handle.appearance.ghosted.add(mesh);
    });
    this.changed(handle, true);
  }
}

export function visibleBounds(models: readonly ModelHandle[], volume: THREE.Box3 | null): THREE.Box3 {
  const bounds = volume?.clone() ?? new THREE.Box3();
  const box = new THREE.Box3();
  for (const model of models) {
    model.root.updateWorldMatrix(true, true);
    model.root.traverseVisible(object => {
      if ((object as THREE.Mesh).isMesh) bounds.union(box.setFromObject(object));
    });
  }
  return bounds;
}
