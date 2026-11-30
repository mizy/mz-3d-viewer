import type { CameraView, Stage } from "../viewer/stage";

/** @entry Keep named views for the lifetime of the open scene. */
export function createCameraBookmarks(stage: Stage, onRestore: () => void): () => void {
  const panel = document.getElementById("viewBookmarks")!;
  const form = document.getElementById("saveViewForm") as HTMLFormElement;
  const name = document.getElementById("viewName") as HTMLInputElement;
  const actions = document.getElementById("savedViewActions")!;
  const select = document.getElementById("savedViews") as HTMLSelectElement;
  const views = new Map<string, CameraView>();
  let nextNumber = 1;

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (stage.active === null) return;
    const id = String(nextNumber++);
    views.set(id, stage.captureCameraView());
    select.add(new Option(name.value.trim() || `视角 ${id}`, id, false, true));
    actions.hidden = false;
    name.value = "";
    select.focus();
  });

  document.getElementById("recallViewBtn")!.addEventListener("click", () => {
    const view = views.get(select.value);
    if (!view) return;
    stage.restoreCameraView(view);
    onRestore();
  });

  document.getElementById("deleteViewBtn")!.addEventListener("click", () => {
    views.delete(select.value);
    select.remove(select.selectedIndex);
    actions.hidden = views.size === 0;
    (actions.hidden ? name : select).focus();
  });

  return () => {
    panel.hidden = stage.modelList.length === 0;
    if (!panel.hidden) return;
    views.clear();
    select.replaceChildren();
    name.value = "";
    actions.hidden = true;
    nextNumber = 1;
  };
}
