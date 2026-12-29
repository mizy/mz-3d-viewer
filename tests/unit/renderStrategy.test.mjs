import { test } from "node:test";
import assert from "node:assert/strict";
import { overBudget } from "../../src/renderer/frames/frameBudget.ts";
import { CullingTrial, renderStrategy } from "../../src/renderer/frames/renderStrategy.ts";

test("geometry size alone never creates meshlets or LOD", () => {
  const full = { batches: false, reduced: false, triangles: 10_000_000, partial: false, canSimplify: true };
  assert.equal(renderStrategy(full), "direct");
  assert.equal(renderStrategy({ ...full, batches: true }), "batched");
  const moving = { ...full, reduced: true };
  assert.equal(renderStrategy(moving), "lod");
  assert.equal(renderStrategy({ ...moving, partial: true }), "cull");
  assert.equal(renderStrategy({ ...moving, batches: true }), "batched");
  assert.equal(renderStrategy({ ...moving, batches: true, partial: true }), "batch-cull");
  assert.equal(renderStrategy({ ...moving, canSimplify: false }), "direct");
  assert.equal(renderStrategy({ ...moving, triangles: 1024 }), "direct");
});

test("vsync jitter is tolerated, either CPU or GPU pressure counts", () => {
  assert.equal(overBudget(17, 2, undefined), false);
  assert.equal(overBudget(17, 18, 2), true);
  assert.equal(overBudget(17, 2, 18), true);
  assert.equal(overBudget(33, 2, undefined), true);
});

test("the renderer samples GPU time asynchronously and consumes a slow reading only once", async () => {
  const { FrameTiming } = await import("../../src/renderer/frames/frameTiming.ts");
  const timing = new FrameTiming();
  let queries = 0;
  const gpu = { backend: { trackTimestamp: false }, hasFeature: () => true,
    resolveTimestampsAsync: async () => { queries++; return 19; } };
  timing.measure(gpu, false, () => assert.equal(gpu.backend.trackTimestamp, false));
  timing.measure(gpu, true, () => assert.equal(gpu.backend.trackTimestamp, true));
  assert.equal(gpu.backend.trackTimestamp, false);
  await Promise.resolve();
  assert.equal(queries, 1);
  assert.equal(timing.takeGpuSample(performance.now()), 19);
  assert.equal(timing.takeGpuSample(performance.now()), undefined);
  assert.equal(timing.recentGpuMs(performance.now() + 181), undefined);
});

test("auto requires sustained pressure, restores on idle and respects quality overrides", async t => {
  const { registerHooks } = await import("node:module");
  const hooks = registerHooks({
    resolve(name, context, next) { return next(name === "./frameBudget" ? name + ".ts" : name, context); }
  });
  t.after(() => { hooks.deregister(); delete globalThis.window; });
  globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
  const { NavigationQuality } = await import("../../src/renderer/frames/navigationQuality.ts");
  const quality = new NavigationQuality(() => {});
  const sample = { cpuMs: 2, drawCalls: 1 };
  for (const time of [0, 33, 66, 83, 116, 149]) quality.update(time, true, sample);
  assert.equal(quality.reduced, false);
  quality.update(182, true, sample);
  assert.equal(quality.reduced, true);
  quality.update(199, true, sample);
  assert.equal(quality.reduced, true);
  quality.update(380, false);
  assert.equal(quality.reduced, false);
  quality.mode = "quality";
  for (const time of [400, 440, 480, 520]) quality.update(time, true, { cpuMs: 40, gpuMs: 40, drawCalls: 1 });
  assert.equal(quality.reduced, false);
  quality.mode = "performance";
  quality.update(540, true);
  assert.equal(quality.reduced, true);
});

test("culling needs a measured win and retries after expiry without accumulating callbacks", () => {
  for (const [cost, enabled] of [[6, true], [9.7, false], [13, false]]) {
    const trial = new CullingTrial();
    const paths = [];
    for (let i = 0; i < 14; i++) {
      const cull = trial.next(i * 16);
      assert.notEqual(cull, undefined);
      assert.equal(trial.next(i * 16 + 1), undefined);
      paths.push(cull);
      trial.record(cull, i < 2 || i === 7 ? 80 : cull ? cost : 10);
    }
    assert.equal(paths.filter(Boolean).length, 7);
    assert.equal(trial.settled, true);
    assert.equal(trial.enabled, enabled);
    assert.equal(trial.next(8000), undefined);
    assert.equal(trial.next(31000), true);
    trial.record(true, NaN);
    assert.equal(trial.next(31001), true);
  }
});
