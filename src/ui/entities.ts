import type { Stage } from "../viewer";
import { EntityRows } from "./entityRows";
import type { PresentMenu } from "./contextMenu";
import { createPartMaterialDetails } from "./partMaterial";

/** @entry Non-modal part inspection stays available while orbiting the model. */
export function createEntities(stage: Stage, menu: PresentMenu, requestRegion: () => void): () => void {
  const panel = document.getElementById("entitiesPanel")!;
  const toggle = document.getElementById("entitiesBtn") as HTMLButtonElement;
  const search = document.getElementById("entitySearch") as HTMLInputElement;
  const list = document.getElementById("entityList")!;
  const isolate = document.getElementById("isolatePartBtn") as HTMLButtonElement;
  const clear = document.getElementById("clearPartBtn") as HTMLButtonElement;
  const hide = document.getElementById("hideSelectedPartsBtn") as HTMLButtonElement;
  const ghost = document.getElementById("ghostSelectedPartsBtn") as HTMLButtonElement;
  const selectedCount = document.getElementById("entitySelectedCount")!;
  const region = document.getElementById("entityRegionSelect") as HTMLButtonElement;
  const multi = document.getElementById("entityMultiSelect") as HTMLButtonElement;
  const multiSelect = () => multi.getAttribute("aria-pressed") === "true";
  const renderMaterial = createPartMaterialDetails();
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
    renderMaterial(handle, handle !== null && handle.selectedParts.size === 1 ? handle.selectedPart : null);
    if (panel.hidden || !handle) return;
    document.getElementById("entityCount")!.textContent = String(handle.parts.length);
    region.disabled = !handle.root.visible;
    const count = handle.selectedParts.size;
    isolate.disabled = clear.disabled = hide.hidden = ghost.hidden = selectedCount.hidden = count === 0;
    selectedCount.textContent = `已选 ${count} 个`;
    const ghosted = count > 0 && [...handle.selectedParts].every(index => handle.appearance.ghosted.has(handle.parts[index].mesh));
    ghost.textContent = ghosted ? "取消半透明" : "半透明";
    ghost.setAttribute("aria-pressed", String(ghosted));
    rows ??= new EntityRows(handle, stage, { menu, renderTree: render, multiSelect });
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
  region.onclick = () => { close(); requestRegion(); };
  multi.onclick = () => multi.setAttribute("aria-pressed", String(!multiSelect()));
  clear.addEventListener("click", () => { stage.selection.clear(); });
  isolate.addEventListener("click", () => { stage.parts.isolateSelected(); });
  hide.addEventListener("click", () => { stage.parts.hideSelected(); });
  ghost.addEventListener("click", () => { stage.parts.ghostSelected(); });
  document.getElementById("showPartsBtn")!.addEventListener("click", () => { stage.parts.showAllActive(); });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      close();
      document.getElementById("toolsToggle")!.focus();
    }
  });
  return render;
}
