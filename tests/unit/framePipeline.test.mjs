import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hooks = registerHooks({
  resolve(name, context, next) { return next(["./framePlan", "./frameBudget"].includes(name) ? name + ".ts" : name, context); }
});
const { planFrame } = await import("../../src/renderer/frames/framePlan.ts");
const { createFramePipeline } = await import("../../src/renderer/frames/framePipeline.ts");
hooks.deregister();

const facts = { style: "solid", route: "full", pixelRatio: 1, navigation: false, modelCount: 1, visibleTriangles: 500000,
  clipped: false, outlined: false, scientific: false, transparency: "weighted", canWeight: true };
const motion = { ...facts, navigation: true, route: "geometry" };

test("only a compatible solid frame may substitute mesh geometry", () => {
  assert.equal(planFrame(facts).mesh, "full");
  assert.equal(planFrame(facts).batchCulling, "forced-only");
  assert.equal(planFrame(motion).mesh, "motion");
  assert.equal(planFrame(motion).compareCulling, true);
  assert.equal(planFrame({ ...motion, modelCount: 2 }).compareCulling, false);
  assert.equal(planFrame({ ...motion, navigation: false }).compareCulling, false);
  assert.equal(planFrame({ ...facts, navigation: true }).budget.uploadBytes, 64 * 2 ** 20);
  for (const [restriction, batches, culling] of [
    [{ clipped: true }, "solid", "auto"],
    [{ outlined: true }, "solid", "off"],
    [{ style: "edges" }, "edges", "auto"],
    [{ style: "wireframe" }, "off", "off"],
    [{ style: "xray" }, "off", "off"]
  ]) {
    const plan = planFrame({ ...motion, ...restriction });
    assert.deepEqual([plan.mesh, plan.batches, plan.batchCulling], ["source", batches, culling]);
  }
});

const model = (format = "stl", visible = true) => ({
  root: { visible }, format, stats: { triangles: 5 }, appearance: { outlines: new Map(), preset: "original" }
});
const frame = () => ({ models: [model()], camera: {}, scene: {}, style: "solid", navigation: false, route: "full", pixelRatio: 1 });

function fixture(options = {}) {
  const calls = [];
  const submit = createFramePipeline({
    geometry: {
      clipped: false,
      begin(input) { calls.push("bind"); options.begin?.(input); },
      end(submitted) { calls.push(submitted ? "restore" : "rollback"); options.end?.(); }
    },
    output: {
      canWeight: options.canWeight ?? true,
      compatible(scene, camera) { calls.push("inspect"); return options.compatible?.(scene, camera) ?? true; },
      draw(input) { calls.push(input.path); options.draw?.(input); }
    }
  });
  return { calls, submit };
}

test("inspect the prepared scene once, including substituted CAD outline targets", () => {
  const input = frame();
  const source = { visible: true }, batch = {}, mark = {};
  input.models[0].appearance.outlines.set(source, mark);
  let bound;
  const { calls, submit } = fixture({
    begin({ plan, targets }) {
      assert.equal(plan.mesh, "source");
      assert.equal(targets.get(source), mark);
      targets.set(batch, mark);
      bound = targets;
    },
    compatible(scene, camera) {
      assert.equal(scene, input.scene);
      assert.equal(camera, input.camera);
      assert.equal(bound.get(batch), mark);
      return true;
    },
    draw({ targets }) { assert.equal(targets, bound); assert.equal(targets.size, 2); }
  });
  assert.equal(submit(input, "weighted").transparency, "weighted");
  assert.deepEqual(calls, ["bind", "inspect", "weighted", "restore"]);
  assert.equal(bound.size, 0);
});

test("late outlines and weighted composition report native resolution and exclude pixel trials", () => {
  const input = { ...frame(), route: "pixels", navigation: true, pixelRatio: 1, outputRatio: 2 };
  for (const path of ["direct", "weighted", "outline"]) {
    const { submit } = fixture({
      compatible: () => path === "weighted",
      begin({ targets }) { if (path === "outline") targets.set({}, {}); }
    });
    const { plan } = submit(input, "weighted");
    assert.equal(plan.pixelEligible, path === "direct");
    assert.equal(plan.budget.pixelRatio, path === "direct" ? 1 : 2);
    assert.equal(plan.scale, path === "direct" ? 0.5 : 1);
    assert.equal(plan.reconstruction, path === "direct" ? "fsr1" : "native");
  }
});

test("fallback keeps outlines and skips material inspection when disabled or unsupported", () => {
  for (const [mode, canWeight, inspect] of [["sorted", true, false], ["weighted", false, false], ["weighted", true, true]]) {
    const input = frame();
    const { calls, submit } = fixture({ canWeight, compatible: () => false });
    input.models[0].appearance.outlines.set({ visible: true }, {});
    assert.equal(submit(input, mode).transparency, "sorted");
    assert.deepEqual(calls, ["bind", ...inspect ? ["inspect"] : [], "outline", "restore"]);
  }
});

test("visible models alone set the page budget and scientific color mode, including empty frames", () => {
  const observed = [];
  const { submit } = fixture({ draw({ plan, path }) {
    observed.push([plan.visibleTriangles, plan.scientific, plan.empty, path]);
  } });
  const hidden = model("vtp", false);
  hidden.appearance.outlines.set({ visible: true }, {});
  const surface = model();
  surface.appearance.outlines.set({ visible: false }, {});
  for (const models of [[surface, hidden], [surface, model("vtp")], []]) submit({ ...frame(), models }, "sorted");
  assert.deepEqual(observed, [[5, false, false, "direct"], [10, true, false, "direct"], [0, false, true, "direct"]]);
});

test("failed preparation, inspection or output rolls back and leaves a clean next frame", () => {
  for (const phase of ["begin", "compatible", "draw", "end"]) {
    let fail = true;
    const input = frame();
    input.models[0].appearance.outlines.set({ visible: true }, {});
    const { calls, submit } = fixture({ [phase]() {
      if (fail) throw Error(phase);
      return false;
    } });
    assert.throws(() => submit(input, "weighted"), new RegExp(phase));
    assert.equal(calls.at(-1), phase === "end" ? "restore" : "rollback");
    if (phase === "begin") assert.deepEqual(calls, ["bind", "rollback"]);
    calls.length = 0;
    fail = false;
    submit(frame(), "sorted");
    assert.deepEqual(calls, ["bind", "direct", "restore"]);
  }
});

test("a volume is a drawable on its own and uses shared sorted depth with a mesh", () => {
  const volume = { ...facts, navigation: true, route: "pixels", pixelRatio: 1, outputRatio: 2, reconstruction: "taau" };
  for (const method of ["ray-marching", "gaussian"]) {
    for (const modelCount of [0, 1]) {
      const plan = planFrame({ ...volume, modelCount, volume: method });
      assert.equal(plan.empty, false);
      assert.equal(plan.reconstruction, "fsr1");
      assert.equal(plan.volume, method);
      assert.equal(plan.transparency, "sorted");
      assert.equal(plan.scale, 0.5);
    }
  }
  const external = planFrame({ ...volume, modelCount: 0, sources: "gaussian" });
  assert.equal(external.empty, false);
  assert.equal(external.volume, undefined);
  assert.equal(external.reconstruction, "fsr1");
  assert.equal(external.transparency, "sorted");
  assert.equal(planFrame({ ...volume, sources: "opaque" }).reconstruction, "taau");
  assert.equal(planFrame({ ...facts, modelCount: 0 }).empty, true);
});

test("native capture, inspection and annotation paths never borrow temporal history", () => {
  const moving = { ...facts, navigation: true, route: "pixels", pixelRatio: 1, outputRatio: 2, reconstruction: "taau" };
  assert.equal(planFrame(moving).reconstruction, "taau");
  assert.equal(planFrame({ ...moving, reconstruction: "auto" }).reconstruction, "fsr1");
  for (const override of [{ navigation: false }, { style: "edges" }, { clipped: true }, { outlined: true },
    { scientific: true }, { style: "xray" }, { reconstruction: "native" }, { route: "geometry" }, { route: "full" }]) {
    const plan = planFrame({ ...moving, ...override });
    assert.equal(plan.reconstruction, "native");
    assert.equal(plan.budget.pixelRatio, 2);
    assert.equal(plan.scale, 1);
  }
});
