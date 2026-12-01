/** @entry Coalesce viewport changes. Keep pending work while the canvas is outside the visible page. */
export function createFrameScheduler(canvas: HTMLCanvasElement, render: () => void) {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView ?? window;
  let inViewport = false;
  let requested = false;
  let capture = false;
  let frame: number | null = null;
  let timer: number | null = null;
  let disposed = false;

  function cancelPending() {
    if (frame !== null) view.cancelAnimationFrame(frame);
    if (timer !== null) view.clearTimeout(timer);
    frame = timer = null;
  }

  function run() {
    frame = timer = null;
    if (disposed || (!capture && (doc.hidden || !inViewport))) return;
    requested = capture = false;
    render();
  }

  function schedule() {
    if (disposed || !requested) return;
    if (doc.hidden) {
      if (frame !== null) view.cancelAnimationFrame(frame);
      frame = null;
      // A hidden document can suspend rAF. An explicit PNG request still needs one draw.
      if (capture && timer === null) timer = view.setTimeout(run, 0);
    } else if (inViewport || capture) {
      if (timer !== null) view.clearTimeout(timer);
      timer = null;
      if (frame === null) frame = view.requestAnimationFrame(run);
    } else {
      cancelPending();
    }
  }

  const observer = new IntersectionObserver(entries => {
    const entry = entries[entries.length - 1];
    inViewport = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
    schedule();
  });
  observer.observe(canvas);
  doc.addEventListener("visibilitychange", schedule);
  return {
    request(forCapture = false) {
      requested = true;
      capture ||= forCapture;
      schedule();
    },
    dispose() {
      disposed = true;
      cancelPending();
      observer.disconnect();
      doc.removeEventListener("visibilitychange", schedule);
    }
  };
}
