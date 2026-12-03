import type { RegionSelection } from "../../data/arrays/screenRegion";
export type RegionSelectionMode = "replace" | "add" | "invert";

export type RegionGesture = RegionSelection & { mode: RegionSelectionMode };

/** @entry Capture an armed primary-pointer rectangle before camera and click selection consume it. */
export function bindRegionSelection(canvas: HTMLCanvasElement, view: {
  armed(): boolean;
  draw(region: RegionSelection | null): void;
  apply(region: RegionGesture | null): void;
}): () => void {
  let drag: { id: number; x: number; y: number; bounds: DOMRectReadOnly } | null = null;
  function region(event: PointerEvent): RegionSelection {
    const { left, top, right, bottom } = drag!.bounds;
    const x = Math.max(left, Math.min(right, event.clientX));
    const y = Math.max(top, Math.min(bottom, event.clientY));
    return { x0: drag!.x, y0: drag!.y, x1: x, y1: y };
  }
  function reset(): void {
    const id = drag?.id;
    drag = null;
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    view.draw(null);
  }
  canvas.addEventListener("pointerdown", event => {
    if (!view.armed() || !event.isPrimary || event.button !== 0) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, bounds: canvas.getBoundingClientRect() };
    canvas.setPointerCapture(event.pointerId);
    view.draw(region(event));
  }, true);
  canvas.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id) return;
    event.stopImmediatePropagation();
    view.draw(region(event));
  }, true);
  canvas.addEventListener("pointerup", event => {
    if (event.pointerId !== drag?.id || event.button !== 0) return;
    event.stopImmediatePropagation();
    const bounds = region(event);
    const mode = event.metaKey || event.ctrlKey ? "invert" : event.shiftKey ? "add" : "replace";
    reset();
    const wide = Math.abs(bounds.x1 - bounds.x0) >= 4;
    const tall = Math.abs(bounds.y1 - bounds.y0) >= 4;
    view.apply(wide && tall ? { ...bounds, mode } : null);
  }, true);
  const cancel = (event: PointerEvent) => {
    if (event.pointerId !== drag?.id) return;
    event.stopImmediatePropagation();
    reset();
    view.apply(null);
  };
  canvas.addEventListener("pointercancel", cancel, true);
  canvas.addEventListener("lostpointercapture", cancel, true);
  return reset;
}
