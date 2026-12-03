import type { DisplayStyle } from "../renderer/geometry/appearance";
import type { Stage } from "../viewer/stage";

export type ContextMenuActions = Readonly<{
  activateModel: (modelId: string) => void;
  fitAll: () => void;
  selectPart: (index: number) => void;
  startRegion: () => void;
  fitPart: (index: number) => void;
  hidePart: (index: number) => void;
  isolatePart: (index: number) => void;
  hideSelection: () => void;
  isolateSelection: () => void;
  ghostSelection: () => void;
  hideModel: (modelId: string) => void;
  showAll: () => void;
  resetView: () => void;
  setStyle: (style: DisplayStyle) => void;
}>;

export type MenuItem = Readonly<{ label: string; run: () => void }> | "separator";

type MenuRequest = {
  x: number; y: number; title: string; items: readonly MenuItem[]; origin: HTMLElement; styles?: boolean; candidates?: boolean;
};
export type PresentMenu = (request: MenuRequest) => void;

const STYLES: readonly { style: DisplayStyle; label: string }[] = [
  { style: "edges", label: "边线" },
  { style: "solid", label: "实体" },
  { style: "wireframe", label: "线框" },
  { style: "xray", label: "X 光" }
];

/** A right press that travels further than this was a pan gesture, not a menu request. */
const PAN_TOLERANCE_PX = 4;

/**
 * @entry Right-click menu for the actions that were previously only reachable through the
 * sidebar: fit, hide, isolate, show everything and reset the view.
 *
 * The menu opens on right pointer-up rather than on `contextmenu`, because the right button also
 * pans the camera; a drag has to stay a drag. `contextmenu` is still cancelled so the browser's
 * own menu never covers it.
 */
export function createContextMenu(stage: Stage, canvas: HTMLCanvasElement, actions: ContextMenuActions) {
  const menu = document.getElementById("contextMenu")!;
  let returnFocus: HTMLElement = canvas;

  let token = 0;
  let pressed: { x: number; y: number } | null = null;

  function close(): void {
    token += 1;
    pressed = null;
    menu.hidden = true;
    menu.replaceChildren();
  }

  function open(clientX: number, clientY: number): void {
    const request = ++token;
    void build(clientX, clientY, request);
  }

  async function build(clientX: number, clientY: number, request: number): Promise<void> {
    const hit = await stage.pick(clientX, clientY, { partAtClick: true });
    if (request !== token || stage.modelList.length === 0) return;
    const model = hit ? stage.modelList.find(model => model.id === hit.modelId) : stage.active;
    const partIndex = hit?.partIndex ?? model?.selectedPart ?? null;
    const pointedPart = hit && model?.parts[hit.partIndex];
    const title = hit && pointedPart ? pointedPart.mesh.name || `部件 ${hit.partIndex + 1}` : "空白处";
    function partAction(action: (index: number) => void) {
      return () => {
        if (partIndex === null || !model?.parts[partIndex] || !stage.modelList.includes(model)) return;
        if (stage.active !== model) actions.activateModel(model.id);
        action(partIndex);
      };
    }
    const items: MenuItem[] = [{ label: "适应视图", run: actions.fitAll }];
    if (pointedPart) {
      items.push({ label: "适应此部件", run: partAction(actions.fitPart) });
    }
    items.push("separator");
    if (pointedPart) {
      items.push({ label: "选择其他部件…", run: () => showCandidates(clientX, clientY) });
      items.push({ label: "隐藏此部件", run: partAction(actions.hidePart) });
      items.push({ label: "只显示此部件", run: partAction(actions.isolatePart) });
    } else if (!hit && model?.selectedParts.size) {
      const forSelection = (run: () => void) => () => { if (stage.active === model) run(); };
      items.push({ label: "隐藏选中", run: forSelection(actions.hideSelection) });
      items.push({ label: "只显示选中", run: forSelection(actions.isolateSelection) });
      const ghosted = [...model.selectedParts].every(index => model.appearance.ghosted.has(model.parts[index].mesh));
      items.push({ label: ghosted ? "恢复选中不透明" : "半透明选中", run: forSelection(actions.ghostSelection) });
    }
    if (hit !== null) {
      const modelId = hit.modelId;
      items.push({ label: "隐藏此模型", run: () => actions.hideModel(modelId) });
    }
    if (stage.active?.root.visible) items.push({ label: "框选部件", run: actions.startRegion });
    items.push({ label: "显示全部", run: actions.showAll });
    items.push("separator");
    items.push({ label: "重置视图（等轴测）", run: actions.resetView });

    present({ x: clientX, y: clientY, title, items, origin: canvas, styles: true });
  }

  function showCandidates(x: number, y: number): void {
    const parts = stage.partsAt(x, y);
    const counts = new Map<string, number>();
    for (const { mesh } of parts) counts.set(mesh.name, (counts.get(mesh.name) ?? 0) + 1);
    const multiModel = new Set(parts.map(part => part.modelId)).size > 1;
    const items: MenuItem[] = parts.map(({ modelId, mesh, index }) => {
      const model = stage.modelList.find(item => item.id === modelId)!;
      const name = mesh.name || `部件 ${index + 1}`;
      const count = counts.get(mesh.name) ?? 0;
      const label = `${multiModel ? model.name + " › " : ""}${name}${mesh.name && count > 1 ? " #" + (index + 1) : ""}`;
      return { label, run: () => {
        if (!stage.modelList.includes(model)) return;
        if (stage.active !== model) actions.activateModel(model.id);
        actions.selectPart(index);
      } };
    });
    if (!items.length) items.push({ label: "关闭", run: close });
    present({ x, y, title: parts.length ? "从前到后选择部件" : "此处无可选部件", items, origin: canvas, candidates: true });
  }

  function present({ x, y, title: name, items, origin, styles, candidates }: MenuRequest): void {
    close();
    returnFocus = origin;
    menu.classList.toggle("selection-candidates", !!candidates);
    const title = document.createElement("div");
    title.className = "context-menu-title";
    title.textContent = name;
    menu.append(title);
    for (const item of items) {
      menu.append(item === "separator" ? separator() : itemButton(item.label, item.run));
    }
    if (styles) menu.append(styleRow(actions.setStyle));

    menu.hidden = false;
    menu.style.left = "0px";
    menu.style.top = "0px";
    const bounds = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.querySelector<HTMLButtonElement>(".context-menu-item")?.focus({ preventScroll: true });
  }

  function separator(): HTMLElement {
    const line = document.createElement("div");
    line.className = "context-menu-sep";
    return line;
  }

  function itemButton(label: string, run: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "context-menu-item";
    button.setAttribute("role", "menuitem");
    button.textContent = label;
    if (menu.classList.contains("selection-candidates")) button.title = label;
    button.addEventListener("click", () => {
      close();
      run();
      if (menu.hidden && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    });
    return button;
  }

  function styleRow(setStyle: (style: DisplayStyle) => void): HTMLElement {
    const row = document.createElement("div");
    row.className = "context-menu-styles";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "显示模式");
    for (const entry of STYLES) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = entry.label;
      button.disabled = entry.style === "edges" && !stage.hasCadEdges;
      button.setAttribute("aria-pressed", String(stage.style === entry.style));
      button.addEventListener("click", () => {
        close();
        setStyle(entry.style);
      });
      row.append(button);
    }
    return row;
  }

  function onPointerDown(event: PointerEvent): void {
    if (!menu.contains(event.target as Node)) close();
    pressed = event.button === 2 && event.target === canvas ? { x: event.clientX, y: event.clientY } : null;
  }

  function onPointerUp(event: PointerEvent): void {
    if (event.button !== 2 || pressed === null) return;
    const distance = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
    pressed = null;
    if (distance <= PAN_TOLERANCE_PX) {
      event.preventDefault();
      open(event.clientX, event.clientY);
    }
  }

  function onContextMenu(event: MouseEvent): void {
    event.preventDefault();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (menu.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      returnFocus.focus({ preventScroll: true });
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0
      : event.key === "End" ? buttons.length - 1
        : event.key === "ArrowDown" ? (current + 1) % buttons.length
          : (current - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus({ preventScroll: !menu.classList.contains("selection-candidates") });
  }

  canvas.addEventListener("contextmenu", onContextMenu);
  // Capture on the window: it sees the canvas press before any controller starts a gesture.
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  canvas.addEventListener("wheel", close, { passive: true });
  menu.addEventListener("contextmenu", onContextMenu);

  function dispose() {
    close();
    canvas.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    canvas.removeEventListener("wheel", close);
    menu.removeEventListener("contextmenu", onContextMenu);
  }
  return { present, dispose };
}
