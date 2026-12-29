import type { BudgetRoute } from "./frameBudget";
import type * as THREE from "three/webgpu";

/** Sample render-pass timestamps without stalling the draw or scheduling idle frames. */
export class FrameTiming {
  private pending = false;
  private next = 0;
  private disabled = false;
  private gpuMs?: number;
  private sampledRoute?: BudgetRoute;
  private fresh = false;
  private measuredAt = -Infinity;
  cpuMs = 0;

  recentGpuMs(now: number, route?: BudgetRoute): number | undefined {
    return this.sampledRoute === route && now - this.measuredAt < 180 ? this.gpuMs : undefined;
  }

  takeGpuSample(now: number, route?: BudgetRoute): number | undefined {
    if (!this.fresh) return undefined;
    this.fresh = false;
    return this.recentGpuMs(now, route);
  }

  measure<T>(renderer: THREE.WebGPURenderer, moving: boolean, draw: () => T, route?: BudgetRoute): T {
    const start = performance.now();
    const backend = renderer.backend;
    const sample = moving && start >= this.next && !this.disabled && !this.pending &&
      "trackTimestamp" in backend && backend.trackTimestamp === false && renderer.hasFeature("timestamp-query");
    if (sample) backend.trackTimestamp = true;
    let submitted = false;
    try {
      const result = draw();
      submitted = true;
      return result;
    } finally {
      this.cpuMs = performance.now() - start;
      if (sample) {
        this.pending = true;
        this.next = start + 100;
        const result = renderer.resolveTimestampsAsync();
        backend.trackTimestamp = false;
        void result.then(duration => {
          if (!submitted || duration === undefined || !Number.isFinite(duration) || duration <= 0) return;
          this.sampledRoute = route;
          this.gpuMs = duration;
          this.fresh = true;
          this.measuredAt = start;
        }, () => { this.disabled = true; }).finally(() => { this.pending = false; });
      }
    }
  }
}
