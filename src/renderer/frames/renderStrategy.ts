export type RenderStrategy = "direct" | "batched" | "cull" | "lod" | "batch-cull";
type Profile = Readonly<{
  batches: boolean;
  reduced: boolean;
  triangles: number;
  partial: boolean;
  canSimplify: boolean;
}>;

/** @entry Batching is lossless. Geometry work requires sustained motion pressure or a user override. */
export function renderStrategy(p: Profile): RenderStrategy {
  const base = p.batches ? "batched" : "direct";
  if (!p.reduced || p.triangles < 100_000) return base;
  if (p.batches) return p.partial ? "batch-cull" : base;
  if (!p.canSimplify) return base;
  return p.partial ? "cull" : "lod";
}

/** Compare alternating direct and culled navigation frames. Never request a frame for a trial. */
export class CullingTrial {
  private readonly direct: number[] = [];
  private readonly culled: number[] = [];
  private step = 0;
  private pending = false;
  private decision?: boolean;
  private expires = 0;

  get enabled(): boolean { return this.decision ?? true; }
  get settled(): boolean { return this.decision !== undefined; }

  next(now: number): boolean | undefined {
    if (this.pending || (this.settled && now < this.expires)) return;
    if (now >= this.expires) {
      this.step = this.direct.length = this.culled.length = 0;
      this.decision = undefined;
    }
    this.pending = true;
    this.expires = now + 3000;
    // Warm up both pipelines before comparing six samples per path in ABBA order.
    return this.step % 4 === 0 || this.step % 4 === 3;
  }

  record(cull: boolean, elapsed: number): void {
    this.pending = false;
    if (!(elapsed > 0 && elapsed < 180)) return;
    if (++this.step <= 2) return;
    (cull ? this.culled : this.direct).push(elapsed);
    if (this.step < 14) return;
    const median = (values: number[]) => {
      values.sort((a, b) => a - b);
      return (values[2] + values[3]) / 2;
    };
    this.decision = median(this.culled) < median(this.direct) * 0.95;
    this.expires += 27000;
  }
}
