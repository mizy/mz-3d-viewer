export type GraphicsMode = "auto" | "quality" | "performance";

const SETTLE_MS = 180;
const SLOW_FRAME_MS = 28;

export function isGraphicsMode(value: unknown): value is GraphicsMode {
  return value === "auto" || value === "quality" || value === "performance";
}

/** @entry Choose one quality level per motion burst, then invalidate once it settles. */
export class NavigationQuality {
  mode: GraphicsMode = "auto";
  reduced = false;
  private lastMotion = -Infinity;
  private slowFrames = 0;
  private restoreTimer: number | null = null;

  constructor(private readonly invalidate: () => void) {}

  update(now: number, moved: boolean): void {
    const elapsed = now - this.lastMotion;
    if (elapsed >= SETTLE_MS) this.reset();
    if (!moved || this.mode === "quality") {
      if (!this.reduced) this.reset();
      return;
    }

    this.lastMotion = now;
    this.slowFrames = elapsed >= SLOW_FRAME_MS && elapsed < SETTLE_MS ? this.slowFrames + 1 : 0;
    // Only consecutive slow motion frames justify lowering automatic quality.
    this.reduced ||= this.mode === "performance" || this.slowFrames >= 3;
    if (this.reduced && this.restoreTimer === null) this.scheduleRestore(SETTLE_MS);
  }

  reset(): void {
    if (this.restoreTimer !== null) window.clearTimeout(this.restoreTimer);
    this.restoreTimer = null;
    this.lastMotion = -Infinity;
    this.slowFrames = 0;
    this.reduced = false;
  }

  private scheduleRestore(delay: number): void {
    this.restoreTimer = window.setTimeout(() => {
      this.restoreTimer = null;
      const remaining = SETTLE_MS - (performance.now() - this.lastMotion);
      if (remaining > 0) this.scheduleRestore(remaining);
      else this.invalidate();
    }, delay);
  }
}

/** Cap the moving backing buffer even on a high-DPI display. */
export function navigationPixelRatio(full: number): number {
  return Math.min(1, full * 0.75);
}
