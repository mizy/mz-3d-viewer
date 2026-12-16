import { runWorkerTask } from "../loaders/cpu";
import {
  createExplodeWorker,
  boxBounds,
  explodeParts,
  setExplodeOffsets,
  type ExplodePart,
  type ExplodeRequest,
  type ExplodeResponse
} from "../renderer";
import { planExplodeLayout } from "../data";
import * as THREE from "three/webgpu";
import type { ModelHandle } from "./modelHandle";

type ExplodeOptions = { animate: boolean; fit: boolean };
type ExplodeJob = { controller: AbortController; options: ExplodeOptions };

type ExplodeHost = {
  active: () => ModelHandle | null;
  invalidate: () => void;
  moved: (handle: ModelHandle) => void;
  fit: (animate: boolean) => void;
};

/** Owns one cancellable layout worker per model. Stage cancels it on removal or rescaling. */
export class ExplodeController {
  private readonly explodeLayouts = new WeakSet<ExplodePart[]>();
  private readonly explodeJobs = new WeakMap<ModelHandle, ExplodeJob>();

  constructor(private readonly host: ExplodeHost) {}

  planning(handle: ModelHandle): boolean { return this.explodeJobs.has(handle); }

  update(models: readonly ModelHandle[], now: number): void {
    for (const handle of models) {
      const explosion = handle.explodeTransition;
      if (!explosion) continue;
      const t = Math.min((now - explosion.started) / 400, 1);
      this.applyExplode(handle, THREE.MathUtils.lerp(explosion.from, handle.explodeTarget!, t * t * (3 - 2 * t)));
      if (t === 1) handle.explodeTransition = null;
    }
  }

  request(handle: ModelHandle, target: number | null, options: ExplodeOptions): void {
    handle.explodeTarget = target;
    if (!target) {
      this.cancel(handle);
      this.moveExplode(handle, 0, options);
      return;
    }
    if (!["step", "iges", "brep"].includes(handle.format) || this.explodeLayouts.has(handle.parts)) {
      this.moveExplode(handle, target, options);
      return;
    }
    const pending = this.explodeJobs.get(handle);
    if (pending) { pending.options = options; return; }
    this.buildExplodeLayout(handle, options);
  }

  private buildExplodeLayout(handle: ModelHandle, options: ExplodeOptions): void {
    const parts = handle.parts;
    const input: ExplodeRequest = { parts: parts.map(part => part.bounds), assembly: boxBounds(handle.box) };
    if (input.parts.some(bounds => !bounds.every(Number.isFinite))) {
      this.explodeLayouts.add(parts);
      this.moveExplode(handle, handle.explodeTarget ?? 0, options);
      return;
    }
    if (parts.length < 64) {
      setExplodeOffsets(parts, planExplodeLayout(input.parts, input.assembly).offsets);
      this.explodeLayouts.add(parts);
      this.moveExplode(handle, handle.explodeTarget ?? 0, options);
      return;
    }
    const job: ExplodeJob = { controller: new AbortController(), options };
    this.explodeJobs.set(handle, job);
    this.host.invalidate();
    const finish = (response?: ExplodeResponse) => {
      if (this.explodeJobs.get(handle) !== job) return;
      this.cancel(handle);
      if (response?.ok) setExplodeOffsets(parts, response.layout.offsets);
      this.explodeLayouts.add(parts);
      this.moveExplode(handle, handle.explodeTarget ?? 0, job.options);
    };
    void runWorkerTask<ExplodeRequest, ExplodeResponse, ExplodeResponse>({
      create: createExplodeWorker, request: input, signal: job.controller.signal,
      onMessage: (response, resolve) => resolve(response)
    }).then(finish, () => finish());
  }

  cancel(handle: ModelHandle): void {
    this.explodeJobs.get(handle)?.controller.abort();
    this.explodeJobs.delete(handle);
  }

  private moveExplode(handle: ModelHandle, target: number, { animate, fit }: ExplodeOptions): void {
    const from = handle.explode;
    const animated = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    handle.explodeTransition = animated ? { from, started: performance.now() } : null;
    // Frame the destination, then restore the current pose before the next rendered frame.
    this.applyExplode(handle, target);
    if (fit && this.host.active() === handle) this.host.fit(animated);
    if (animated) this.applyExplode(handle, from);
  }

  private applyExplode(handle: ModelHandle, ratio: number): void {
    handle.explode = ratio;
    explodeParts(handle.parts, handle.explode);
    handle.box.setFromObject(handle.root);
    this.host.moved(handle);
  }
}
