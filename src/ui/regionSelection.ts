import { bindRegionSelection } from "../interaction/picking/region";
import type { Stage } from "../viewer/stage";

/** @entry One gesture selects a window or crossing region without moving the view. */
export function createRegionSelection(stage: Stage, canvas: HTMLCanvasElement, refresh: () => void, beforePicking: () => void) {
  const notice = document.getElementById("regionNotice")!;
  const rectangle = document.getElementById("regionRectangle")!;
  let modelId: string | null = null;
  const reset = bindRegionSelection(canvas, {
    armed: () => modelId !== null,
    draw(region) {
      rectangle.hidden = !region;
      if (!region) return;
      const { x0, y0, x1, y1 } = region;
      rectangle.classList.toggle("crossing", x1 < x0);
      rectangle.style.left = Math.min(x0, x1) + "px";
      rectangle.style.top = Math.min(y0, y1) + "px";
      rectangle.style.width = Math.abs(x1 - x0) + "px";
      rectangle.style.height = Math.abs(y1 - y0) + "px";
    },
    apply(region) {
      const id = modelId;
      cancel();
      if (!region || stage.active?.id !== id) return;
      stage.selectRegion(region);
      refresh();
    }
  });
  function cancel(): void {
    if (modelId === null) return;
    modelId = null;
    reset();
    canvas.classList.remove("region-pick");
    notice.hidden = true;
  }
  function start(): void {
    if (!stage.active?.root.visible) return;
    beforePicking();
    modelId = stage.active.id;
    stage.setHoveredSurface(null);
    canvas.classList.add("region-pick");
    notice.hidden = false;
    canvas.focus({ preventScroll: true });
  }
  document.getElementById("regionCancel")!.onclick = cancel;
  window.addEventListener("blur", cancel);
  window.addEventListener("resize", cancel);
  window.addEventListener("keydown", event => { if (event.key === "Escape") cancel(); });
  return { start, cancel, active: () => modelId !== null, sync: () => { if (modelId && stage.active?.id !== modelId) cancel(); } };
}
