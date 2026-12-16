import type { Stage } from "../viewer";

/** Keep a gesture token only while the pointer is down. Keyboard steps stay discrete. */
export function sliderGesture(slider: HTMLInputElement): () => object | undefined {
  let token: object | undefined;
  const end = () => { token = undefined; };
  slider.addEventListener("pointerdown", () => { token = {}; });
  for (const event of ["change", "pointerup", "pointercancel", "lostpointercapture", "blur"]) {
    slider.addEventListener(event, end);
  }
  return () => token;
}

/** Native text editing and browser shortcuts retain priority outside the viewer history. */
export function bindHistory(stage: Stage, sync: () => void): void {
  window.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
    if (event.target instanceof HTMLElement && (event.target.isContentEditable ||
      event.target.matches("textarea, input:not([type=range]):not([type=checkbox])"))) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    const changed = key === "y" || event.shiftKey ? stage.commands.redo() : stage.commands.undo();
    if (!changed) return;
    event.preventDefault();
    sync();
  });
}
