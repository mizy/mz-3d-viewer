import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { frameBudget, budgetPixelRatio, chooseRoute, pageErrorLimit } from "../../src/renderer/frames/frameBudget.ts";
import { FrameTiming } from "../../src/renderer/frames/frameTiming.ts";
import { PageResidency } from "../../src/renderer/geometry/pageResidency.ts";

const hooks = registerHooks({
  resolve(name, context, next) { return next(name === "./frameBudget" ? name + ".ts" : name, context); }
});
const { NavigationQuality } = await import("../../src/renderer/frames/navigationQuality.ts");
const { planFrame } = await import("../../src/renderer/frames/framePlan.ts");
hooks.deregister();

const scene = { visibleTriangles: 31_020_482, navigation: true, pixelRatio: 2, style: "solid",
  modelCount: 1, clipped: false, scientific: false, outlined: false, transparency: "sorted", canWeight: false };
const load = { ...scene, geometryEligible: true, residentBytes: 100, uploadedBytes: 0, preparing: false, deferred: false };
const sample = { cpuMs: 4, drawCalls: 261, load };

test("pixel pressure cannot request LOD and geometry pressure preserves the native pixel ratio", () => {
  for (const [route, mesh, ratio] of [["full", "full", 2], ["pixels", "full", 1],
    ["geometry", "motion", 2], ["combined", "motion", 1]]) {
    const pixelRatio = budgetPixelRatio(2, route);
    const plan = planFrame({ ...scene, route, pixelRatio });
    assert.deepEqual([plan.mesh, plan.budget.pixelRatio], [mesh, ratio]);
    assert.equal(plan.budget.triangles, 1_000_000);
    assert.equal(plan.budget.pageErrorPx, mesh === "motion" ? 8 : 3);
  }
  assert.equal(frameBudget({ ...scene, visibleTriangles: 3_000_000, route: "geometry" }).pageErrorPx, 3);
  assert.equal(pageErrorLimit(8, 2.2), 3);
  assert.equal(pageErrorLimit(8, 4.4), 6);
  assert.equal(pageErrorLimit(8, 12), 8);
  assert.equal(pageErrorLimit(8, NaN), 3);
  assert.equal(pageErrorLimit(12, 2.2, true), 4.5);
  assert.equal(pageErrorLimit(12, 9, true), 12);
  assert.equal(chooseRoute({ ...sample, elapsed: 34, gpuMs: 25 }), "geometry");
  assert.equal(chooseRoute({ ...sample, elapsed: 34, load: { ...load, geometryEligible: false } }), "pixels");
  assert.equal(chooseRoute({ ...sample, elapsed: 34, cpuMs: 30 }), "full");
});

test("page admission tracks actual incremental bytes, pins the current frame and removes the cap for capture", () => {
  const cache = new PageResidency();
  const active = frameBudget({ ...scene, route: "geometry" });
  const capture = frameBudget({ ...scene, route: "full", navigation: false });
  const a = {}, b = {};
  const bytes = 2 ** 20;
  const released = [];
  cache.begin(active);
  assert(cache.admit(a, 10 * bytes, () => released.push(a)));
  assert(cache.admit(a, 13 * bytes, () => released.push(a)));
  assert.equal(cache.uploaded, 13 * bytes);
  assert(!cache.admit(b, 5 * bytes, () => released.push(b)));
  assert(cache.deferred);
  cache.begin(capture);
  assert(cache.admit(b, 80 * bytes, () => released.push(b)));
  assert(cache.admit(a, 13 * bytes, () => released.push(a)));
  assert.equal(cache.uploaded, 80 * bytes);
  assert(!cache.deferred);
  cache.begin({ ...active, residentBytes: 10 * bytes });
  assert(cache.admit(a, 13 * bytes, () => released.push(a)));
  cache.trim();
  assert.equal(cache.uploaded, 0);
  assert.deepEqual(released, [b]);
  assert.equal(cache.bytes, 13 * bytes);
});

function gesture(t) {
  globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
  t.after(() => { delete globalThis.window; });
  const quality = new NavigationQuality(() => assert.fail("unexpected redraw"));
  let now = 0;
  function step(elapsed, changes = {}) {
    now += elapsed;
    quality.update(now, true, { ...sample, ...changes });
    return quality.route;
  }
  return { step, quality };
}

test("automatic quality ignores page warmup, rejects a loss and waits for a new gesture", t => {
  const { step } = gesture(t);
  for (let i = 0; i < 4; i++) step(33);
  for (let i = 0; i < 10; i++) assert.equal(step(33, { load: { ...load, preparing: true } }), "geometry");
  for (let i = 0; i < 6; i++) assert.equal(step(33), "geometry");
  for (let i = 0; i < 10; i++) assert.equal(step(33), "full");
  assert.equal(step(200), "full");
  for (let i = 0; i < 3; i++) step(33);
  for (let i = 0; i < 12; i++) assert.equal(step(16), "geometry");
  assert.equal(step(181), "full");
});

test("sparse GPU samples can trigger a trial and are never replaced by cheap CPU submissions", t => {
  const { step } = gesture(t);
  step(16);
  for (let i = 0; i < 3; i++) {
    assert.equal(step(16, { gpuMs: 24 }), i === 2 ? "geometry" : "full");
    for (let j = 0; j < 5; j++) step(16);
  }
  for (let i = 0; i < 4; i++) assert.equal(step(16, { gpuMs: 25 }), "geometry");
  assert.equal(step(16, { gpuMs: 25 }), "full");
});

test("a timestamp from a previous route cannot decide the new route's trial", async () => {
  const timing = new FrameTiming();
  const gpu = { backend: { trackTimestamp: false }, hasFeature: () => true, resolveTimestampsAsync: async () => 31 };
  timing.measure(gpu, true, () => {}, "full");
  await Promise.resolve();
  assert.equal(timing.takeGpuSample(performance.now(), "pixels"), undefined);
  assert.equal(timing.takeGpuSample(performance.now(), "full"), undefined);
});

test("a single slow outlier cannot make an unhelpful reduction look faster", t => {
  const { step } = gesture(t);
  for (const time of [16, 30, 30, 110]) step(time);
  for (let i = 0; i < 6; i++) assert.equal(step(29), "geometry");
  assert.equal(step(29), "full");
});

test("lost GPU timing exits the trial without requesting more samples or frames", t => {
  const { step } = gesture(t);
  step(16);
  for (let i = 0; i < 3; i++) step(16, { gpuMs: 24 });
  assert.equal(step(16), "geometry");
  for (let i = 0; i < 100; i++) step(16);
  assert.equal(step(16), "full");
});

test("a failed submission releases timing state and cannot publish a slow GPU measurement", async () => {
  const timing = new FrameTiming();
  const gpu = { backend: { trackTimestamp: false }, hasFeature: () => true, resolveTimestampsAsync: async () => 45 };
  assert.throws(() => timing.measure(gpu, true, () => { throw Error("failed draw"); }, "full"), /failed draw/);
  await Promise.resolve();
  assert.equal(gpu.backend.trackTimestamp, false);
  assert.equal(timing.takeGpuSample(performance.now(), "full"), undefined);
});

test("a GPU trial fixes its input size per gesture and exits if the entire reconstruction costs too much", t => {
  const { step, quality } = gesture(t);
  const pixels = { load: { ...load, geometryEligible: false } };
  step(16);
  for (const gpuMs of [35, 30, 100]) step(16, { ...pixels, gpuMs });
  assert.equal(quality.route, "pixels");
  assert.equal(quality.pixelBaseline, 35);
  assert.equal(budgetPixelRatio(2, quality.route, quality.pixelBaseline), 1.25);
  assert.equal(budgetPixelRatio(2, "pixels", 18), 1.75);
  assert.equal(budgetPixelRatio(1, "pixels", 90), 0.5);
  assert.equal(budgetPixelRatio(2, "geometry", 90), 2);
  for (let i = 0; i < 7; i++) step(16, { ...pixels, gpuMs: 34 });
  assert.equal(quality.route, "full");
  step(200);
  assert.equal(quality.pixelBaseline, undefined);
  assert.equal(chooseRoute({ ...sample, load: { ...pixels.load, pixelEligible: false }, elapsed: 33 }), "full");
});

test("geometry, combined and tight each require fresh samples, losses keep the last win", t => {
  const { step, quality } = gesture(t);
  const observe = (ms, n) => { for (let i = 0; i < n; i++) step(16, { gpuMs: ms, load: { ...load, pixelEligible: true } }); };
  step(16);
  observe(42, 3);
  assert.equal(quality.route, "geometry");
  observe(31, 9);
  assert.equal(quality.route, "geometry");
  observe(31, 1);
  assert.equal(quality.route, "combined");
  assert.equal(quality.pixelBaseline, 31);
  const ratio = budgetPixelRatio(2, quality.route, 31);
  assert(ratio < 2);
  observe(22, 10);
  assert.equal(quality.route, "tight");
  const tight = budgetPixelRatio(2, quality.route, quality.pixelBaseline);
  assert(tight < ratio);
  const plan = planFrame({ ...scene, route: quality.route, outputRatio: 2, pixelRatio: tight });
  assert.equal(plan.mesh, "motion");
  assert.equal(plan.reconstruction, "fsr1");
  observe(23, 12);
  assert.equal(quality.route, "combined");
  assert.equal(budgetPixelRatio(2, quality.route, quality.pixelBaseline), ratio);
  assert.equal(step(181), "full");
});

test("failed combined trial restores geometry and protected passes never try pixel reduction", t => {
  const { step, quality } = gesture(t);
  for (const pixelEligible of [true, false]) {
    step(190);
    const sample = { load: { ...load, pixelEligible } };
    for (let i = 0; i < 3; i++) step(50, sample);
    for (let i = 0; i < 10; i++) step(32, sample);
    assert.equal(quality.route, pixelEligible ? "combined" : "geometry");
    for (let i = 0; i < 7; i++) step(32, sample);
    assert.equal(quality.route, "geometry");
  }
});
