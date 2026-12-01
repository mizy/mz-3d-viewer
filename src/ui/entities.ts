import { EntityRows } from "./entityRows";
import type { PresentMenu } from "./contextMenu";
import type { Stage } from "../viewer/stage";

/** @entry Non-modal part inspection stays available while orbiting the model. */
export function createEntities(stage: Stage, menu: PresentMenu, refresh: () => void): () => void {
  const panel = document.getElementById("entitiesPanel")!;
  const toggle = document.getElementById("entitiesBtn") as HTMLButtonElement;
  const search = document.getElementById("entitySearch") as HTMLInputElement;
  const list = document.getElementById("entityList")!;
  const isolate = document.getElementById("isolatePartBtn") as HTMLButtonElement;
  const clear = document.getElementById("clearPartBtn") as HTMLButtonElement;
  let rows: EntityRows | undefined;
  const empty = document.createElement("li");
  empty.className = "empty";
  const close = (): void => {
    if (panel.hidden) return;
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  };

  const render = (): void => {
    const handle = stage.active;
    toggle.disabled = handle === null;
    if (!handle) close();
    if (rows && rows.model !== handle) { rows = undefined; list.replaceChildren(); }
    if (panel.hidden || !handle) return;
    document.getElementById("entityCount")!.textContent = String(handle.parts.length);
    isolate.disabled = clear.disabled = handle.selectedPart === null;
    rows ??= new EntityRows(handle, stage, { menu, renderTree: render, refresh });
    empty.remove();
    if (!rows.render(list, search.value.trim().toLocaleLowerCase())) {
      empty.textContent = "没有匹配的部件";
      list.append(empty);
    }
  };
  toggle.addEventListener("click", () => {
    if (!panel.hidden) { close(); return; }
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    document.getElementById("explodePanel")!.hidePopover();
    render();
  });
  document.getElementById("entitiesClose")!.addEventListener("click", close);
  for (const id of ["sidebarToggle", "explodeBtn", "materialBtn", "measureBtn"]) {
    document.getElementById(id)!.addEventListener("click", close);
  }
  search.addEventListener("input", render);
  clear.addEventListener("click", () => { stage.selectPart(null); refresh(); });
  isolate.addEventListener("click", () => {
    const index = stage.active?.selectedPart;
    if (index != null) { stage.isolatePart(index); refresh(); }
  });
  document.getElementById("showPartsBtn")!.addEventListener("click", () => { stage.showAllParts(); refresh(); });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      close();
      document.getElementById("toolsToggle")!.focus();
    }
  });
  return render;
}
