type NavigationInput = {
  interrupt: () => void;
  requestFrame: () => void;
  pivot: (x: number, y: number) => void;
};

/** @entry Convert screen gestures into navigation intents. The host owns the camera and render scheduling. */
export function bindNavigationInput(canvas: HTMLCanvasElement, input: NavigationInput, signal: AbortSignal): void {
  const options = { passive: true, signal };
  canvas.addEventListener("wheel", input.interrupt, options);
  canvas.addEventListener("pointerdown", (event) => {
    input.interrupt();
    if (event.button === 0 && event.pointerType !== "touch") input.pivot(event.clientX, event.clientY);
  }, options);
  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons !== 0 || event.pointerType === "touch") input.requestFrame();
  }, options);
}
