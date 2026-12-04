type NavigationInput = {
  interrupt: () => void;
  requestFrame: () => void;
  pivot: (x: number, y: number, signal: AbortSignal) => Promise<void>;
  wheelWhileDragging: (event: WheelEvent) => boolean;
  releasePivot: () => void;
};

type PendingDrag = {
  pointerId: number;
  abort: AbortController;
  events: (PointerEvent | WheelEvent)[] | null;
};

/** @entry Convert screen gestures into navigation intents. The host owns the camera and render scheduling. */
export function bindNavigationInput(canvas: HTMLCanvasElement, input: NavigationInput, signal: AbortSignal): void {
  const doc = canvas.ownerDocument;
  const options = { passive: true, signal };
  let drag: PendingDrag | null = null;

  canvas.addEventListener("pointerdown", (event) => {
    input.interrupt();
    if (event.button !== 0 || !event.isPrimary || event.pointerType === "touch" ||
        event.ctrlKey || event.metaKey || event.shiftKey) return;
    drag?.abort.abort();
    const next = { pointerId: event.pointerId, abort: new AbortController(), events: [] };
    drag = next;
    void input.pivot(event.clientX, event.clientY, next.abort.signal).catch(error => {
      if (!next.abort.signal.aborted) console.warn("Could not pick the rotation centre", error);
    }).finally(() => resume(next));
  }, options);

  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons !== 0 || event.pointerType === "touch") input.requestFrame();
  }, options);
  // Three.js registers its drag handlers on the document or window at pointerdown.
  // Canvas tools still see the original motion and can distinguish a drag from a click.
  doc.addEventListener("pointermove", event => {
    const events = drag?.events;
    if (!events || drag?.pointerId !== event.pointerId) return;
    event.stopImmediatePropagation();
    if (events.at(-1)?.type === "pointermove") events.pop();
    events.push(event);
  }, options);

  canvas.addEventListener("wheel", event => {
    input.interrupt();
    if (drag === null) return;
    if (drag.events !== null) drag.events.push(event);
    else if (!input.wheelWhileDragging(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true, signal });

  function replay(ready: PendingDrag, includeMoves: boolean): void {
    const events = ready.events;
    if (events === null) return;
    ready.events = null;
    for (const event of events) {
      if (event.type === "wheel") canvas.dispatchEvent(event);
      else if (includeMoves) doc.dispatchEvent(event);
    }
  }

  function resume(ready: PendingDrag): void {
    if (signal.aborted || drag !== ready) return;
    replay(ready, true);
    input.requestFrame();
  }

  function end(event: PointerEvent): void {
    if (drag?.pointerId !== event.pointerId) return;
    drag.abort.abort();
    // A released drag can be dropped before its first frame. Its wheel input can still be applied.
    if (event.type === "pointerup") replay(drag, false);
    drag = null;
    input.releasePivot();
    input.requestFrame();
  }

  doc.addEventListener("pointerup", end, { capture: true, ...options });
  doc.addEventListener("pointercancel", end, { capture: true, ...options });
  canvas.addEventListener("lostpointercapture", end, options);
  signal.addEventListener("abort", () => drag?.abort.abort(), { once: true });
}
