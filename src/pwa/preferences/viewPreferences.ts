/** The app's persisted view preference keys. */
const keys = {
  controller: "mz-3d-viewer.controller",
  projection: "mz-3d-viewer.projection",
  edgeWidth: "mz-3d-viewer.edge-width",
  graphics: "mz-viewer.graphics-mode",
  scenePreset: "mz-3d-viewer.scene-preset",
  transparency: "mz-3d-viewer.transparency"
} as const;

export function readPreference(key: keyof typeof keys): string | null {
  try {
    return localStorage.getItem(keys[key]);
  } catch {
    return null;
  }
}

export function storePreference(key: keyof typeof keys, value: string): void {
  try {
    localStorage.setItem(keys[key], value);
  } catch {
    // Private mode or a partitioned storage block: navigation still works, it just forgets.
  }
}
