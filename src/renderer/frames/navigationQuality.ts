import { nextRoute, overBudget, type BudgetRoute, type BudgetSample } from "./frameBudget";

export type GraphicsMode = "auto" | "quality" | "performance";
const SETTLE_MS = 180;

export function isGraphicsMode(value: unknown): value is GraphicsMode {
  return value === "auto" || value === "quality" || value === "performance";
}

/** Compare the same timing signal before and after a change. Never synthesize GPU samples from CPU time. */
class BudgetTrial {
  private readonly costs: number[] = [];
  private warmup = 2;
  private elapsed = 0;

  private readonly signal: "cpuMs" | "gpuMs" | "elapsed";
  private readonly baseline: number;

  constructor(signal: "cpuMs" | "gpuMs" | "elapsed", baseline: number) {
    this.signal = signal;
    this.baseline = baseline;
  }

  observe(sample: BudgetSample): boolean | undefined {
    if (sample.load?.deferred || sample.load?.preparing || this.warmup-- > 0) return;
    this.elapsed += sample.elapsed;
    if (this.elapsed > 1500) return false;
    const cost = sample[this.signal];
    if (cost === undefined || !(cost > 0 && cost < SETTLE_MS)) return;
    this.costs.push(cost);
    if (this.costs.length < 5) return;
    this.costs.sort((a, b) => a - b);
    return this.costs[2] <= this.baseline * 0.9;
  }
}

/** @entry One trial per level in a continuous gesture. Idle resets the decision and schedules just one exact frame. */
export class NavigationQuality {
  mode: GraphicsMode = "auto";
  route: BudgetRoute = "full";
  pixelBaseline?: number;
  private lastMotion = -Infinity;
  private readonly slowFrames: BudgetSample[] = [];
  private readonly slowGpu: number[] = [];
  private accepted: BudgetRoute = "full";
  private stopped = false;
  private trial?: BudgetTrial;
  private restoreTimer: number | null = null;

  private readonly invalidate: () => void;
  constructor(invalidate: () => void) { this.invalidate = invalidate; }

  get reduced(): boolean { return this.route !== "full"; }

  update(now: number, moved: boolean, previous?: Omit<BudgetSample, "elapsed">): void {
    const elapsed = now - this.lastMotion;
    if (elapsed >= SETTLE_MS) this.reset();
    if (!moved || this.mode === "quality") return;
    this.lastMotion = now;
    if (this.mode === "performance") this.route = "combined";
    else if (elapsed < SETTLE_MS && previous) this.observe({ ...previous, elapsed });
    if (this.reduced && this.restoreTimer === null) this.scheduleRestore(SETTLE_MS);
  }

  private observe(sample: BudgetSample): void {
    if (this.trial) {
      const win = this.trial.observe(sample);
      if (win === undefined) return;
      this.trial = undefined;
      this.slowFrames.length = this.slowGpu.length = 0;
      if (win) this.accepted = this.route;
      else {
        this.route = this.accepted;
        this.stopped = true;
        if (this.reduced) return;
        this.pixelBaseline = undefined;
        if (this.restoreTimer !== null) window.clearTimeout(this.restoreTimer);
        this.restoreTimer = null;
      }
      return;
    }
    if (this.stopped || sample.load?.deferred || sample.load?.preparing) return;
    const { elapsed, cpuMs, gpuMs } = sample;
    // Timestamp queries arrive less often than frames. Unmeasured frames are neutral for the GPU streak.
    if (gpuMs !== undefined) {
      if (overBudget(0, 0, gpuMs)) this.slowGpu.push(gpuMs);
      else this.slowGpu.length = 0;
    }
    if (overBudget(elapsed, cpuMs, undefined)) this.slowFrames.push(sample);
    else this.slowFrames.length = 0;
    if (this.slowFrames.length < 3 && this.slowGpu.length < 3) return;
    this.route = nextRoute(this.accepted, sample);
    if (this.route === this.accepted) { this.stopped = true; return; }
    const median = (values: number[]) => values.sort((a, b) => a - b)[1];
    if (this.slowGpu.length === 3) {
      const baseline = median(this.slowGpu);
      if (this.route === "pixels" || this.route === "combined") this.pixelBaseline = baseline;
      this.trial = new BudgetTrial("gpuMs", baseline);
    } else {
      const cpu = median(this.slowFrames.map(frame => frame.cpuMs));
      const interval = median(this.slowFrames.map(frame => frame.elapsed));
      this.trial = cpu >= interval / 1.5 ? new BudgetTrial("cpuMs", cpu) : new BudgetTrial("elapsed", interval);
    }
  }

  reset(): void {
    if (this.restoreTimer !== null) window.clearTimeout(this.restoreTimer);
    this.restoreTimer = null;
    this.slowFrames.length = this.slowGpu.length = 0;
    this.pixelBaseline = undefined;
    this.accepted = "full";
    this.stopped = false;
    this.trial = undefined;
    this.route = "full";
    this.lastMotion = -Infinity;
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
