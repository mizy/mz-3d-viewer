import assert from "node:assert/strict";
import { test } from "node:test";
import { checkModule } from "../../scripts/architecture-rules.mjs";

function rejects(file, code, reason) {
  const failures = checkModule(file, code);
  assert.match(failures.join("\n"), reason, `${file} should reject ${code.slice(0, 100)}`);
}

test("composition, SDK and core modules use declared directions and public paths", () => {
  assert.deepEqual(checkModule("ui/menu.ts", 'import { Stage } from "../viewer";'), []);
  assert.deepEqual(checkModule("lib/data.ts", 'export { readStl } from "../loaders/cpu";'), []);
  assert.deepEqual(checkModule("viewer/demo.ts", 'import type { Stage } from "./stage";'), []);
  for (const [file, source] of [
    ["main.ts", "./viewer/stage"], ["ui/menu.ts", "../viewer/stage"],
    ["viewer/demo.ts", "../ui"], ["lib/viewer.ts", "../ui"],
    ["data/arrays/a.ts", "../../renderer"], ["renderer/geometry/a.ts", "../../data/arrays/surface"],
    ["interaction/picking/a.ts", "../../loaders/cpu"]
  ]) rejects(file, `import { value } from "${source}";`, /cannot import/);
});

test("re-exports, import types and async imports cannot bypass the entry", () => {
  for (const code of [
    'export * from "../data/catalog/dataset";',
    'export type { SurfaceDataset } from "../data/catalog/dataset";',
    'type A = import("../data/catalog/dataset").SurfaceDataset;',
    'void import("../data/catalog/dataset");'
  ]) rejects("ui/menu.ts", code, /cannot import/);
  rejects("ui/menu.ts", "void import(target)", /literal module path/);
  rejects("ui/menu.ts", 'require("../viewer/stage")', /ES imports/);
  rejects("data/index.ts", 'export * from "./arrays/surface";', /explicitly re-export/);
  rejects("viewer/index.ts", 'export { value } from "./../renderer";', /cannot import/);
  assert.deepEqual(checkModule("data/index.ts", 'export type { Bounds } from "./arrays/surface";'), []);
});

test("frame planning stays pure and only the viewport composes passes", () => {
  const check = (file, code) => assert.deepEqual(checkModule("renderer/frames/" + file + ".ts", code), []);
  check("framePlan", 'import type { DisplayStyle } from "../geometry/appearance";');
  check("framePlan", 'import { frameBudget } from "./frameBudget";');
  check("framePlan", 'import type { VolumeMethod } from "../../data";');
  check("viewportRenderer", 'import { VolumeLayer } from "../volume/volumeLayer";');
  check("outputPass", 'import { ReconstructionPass } from "./reconstruction";');
  check("framePipeline", 'import { planFrame } from "./framePlan";');
  check("geometryPass", 'import type { GeometryInput } from "./framePipeline";');
  check("outputPass", 'import { createInspectionOutline } from "./inspectionOutline";');
  check("viewportRenderer", 'import { GeometryPass } from "./geometryPass";');
  for (const [file, code] of [
    ["framePlan", 'import { VolumeMethod } from "../../data";'],
    ["geometryPass", 'import { createGaussian } from "../volume/gaussian";'],
    ["outputPass", 'import { VolumeLayer } from "../volume/volumeLayer";'],
    ["geometryPass", 'import { ReconstructionPass } from "./reconstruction";'],
    ["frameBudget", 'import { FrameTiming } from "./frameTiming";'],
    ["frameBudget", 'import type { Camera } from "three/webgpu";'],
    ["geometryPass", 'import { frameBudget } from "./frameBudget";'],
    ["outputPass", 'import { frameBudget } from "./frameBudget";'],
    ["framePlan", 'import * as THREE from "three/webgpu";'],
    ["framePlan", 'import { materials } from "../geometry/appearance";'],
    ["renderStrategy", 'import { ScenePages } from "../geometry/scenePages";'],
    ["framePipeline", 'import { Camera } from "three/webgpu";'],
    ["framePipeline", 'import type { GeometryPass } from "./geometryPass";'],
    ["geometryPass", 'void import("./outputPass.ts");'],
    ["geometryPass", 'export * from "./weightedTransparency";'],
    ["geometryPass", 'import { createFramePipeline } from "./framePipeline";'],
    ["outputPass", 'import { GeometryPass } from "../frames/geometryPass";'],
    ["frameLoop", 'import { ViewportRenderer } from "./viewportRenderer";'],
    ["viewportRenderer", 'import { createInspectionOutline } from "./inspectionOutline";']
  ]) rejects("renderer/frames/" + file + ".ts", code, /cannot import/);
  rejects("renderer/geometry/scenePages.ts", 'import { frameBudget } from "../frames/frameBudget";', /cannot import/);
  rejects("renderer/index.ts", 'export { OutputPass } from "./frames/outputPass";', /cannot import/);
});

test("renderer has a type-only exception for the parsed scene contract", () => {
  const file = "renderer/geometry/example.ts";
  assert.deepEqual(checkModule(file, 'import type { ParsedModel } from "../../loaders";'), []);
  rejects(file, 'import { ParsedModel } from "../../loaders";', /cannot import/);
  rejects(file, 'import type { Other } from "../../loaders";', /cannot import/);
});

test("worker creation stays in its owner even when the caller uses a public API", () => {
  const worker = path => `new Worker(new URL("${path}", import.meta.url))`;
  assert.deepEqual(checkModule("viewer/job.ts", worker("./job.worker.ts")), []);
  rejects("ui/menu.ts", worker("../viewer/job.worker.ts"), /cannot import/);
  rejects("ui/menu.ts", 'new Worker("../viewer/job.worker.ts")', /local module URL/);
});

test("scoped subscriptions and DOM inputs remain available without a global bus", () => {
  assert.deepEqual(checkModule("ui/menu.ts", 'stage.on("render", draw); slider.dispatchEvent(new Event("input"));'), []);
  rejects("viewer/job.ts", "window.dispatchEvent(event)", /global dispatchEvent/);
  rejects("ui/menu.ts", 'new CustomEvent("viewer:change")', /typed scoped subscription/);
});

test("UI uses grouped Stage operations instead of legacy flat methods", () => {
  assert.deepEqual(checkModule("ui/menu.ts", 'stage.parts.hide(0); stage.view.goTo("iso");'), []);
  rejects("ui/menu.ts", "stage.setSections([]);", /use a grouped Stage API/);
  rejects("ui/menu.ts", "stage.togglePartSelection([0]);", /use a grouped Stage API/);
  rejects("ui/menu.ts", "stage.pick(10, 20);", /use a grouped Stage API/);
});

test("nonblank line budgets constrain new files and existing composition roots", () => {
  for (const [file, limit] of [["viewer/new.ts", 500], ["viewer/stage.ts", 845], ["ui/app.ts", 633]]) {
    const source = "// a line\n\n".repeat(limit);
    assert.deepEqual(checkModule(file, source), []);
    rejects(file, source + "void 0;", /extract a responsibility/);
  }
});

test("Prism contracts stay independent of adapters, persistence and scene objects", () => {
  const contract = "data/contracts/cluster.ts";
  assert.deepEqual(checkModule(contract, 'import type { Point3 } from "../arrays/surface";'), []);
  for (const source of ["../lifecycle/cadCache", "../../loaders/cpu", "../../renderer", "three/webgpu"]) {
    rejects(contract, `import type { Detail } from "${source}";`, /cannot import/);
  }
  assert.deepEqual(checkModule("loaders/cad/prism.ts", 'import type { GeometryCluster } from "../../data";'), []);
  rejects("loaders/cad/prism.ts", 'import { decode } from "../../renderer";', /cannot import/);
});

test("reserved compute implementations share the data protocol without importing each other or the view", () => {
  for (const domain of ["renderer", "postprocessing"]) {
    const adapter = domain + "/compute/bounds.ts";
    assert.deepEqual(checkModule(adapter, 'import type { Bounds } from "../../data"; import { run } from "./kernel";'), []);
    assert.deepEqual(checkModule(domain + "/index.ts", 'export { bounds } from "./compute/bounds";'), []);
    rejects(adapter, 'import { Stage } from "../../viewer";', /cannot import/);
    rejects(adapter, 'import type { ParsedModel } from "../../loaders";', /cannot import/);
    rejects(adapter, 'void import("../fields/pressure");', /cannot import/);
    rejects(domain + "/fields/display.ts", 'void import("../compute/bounds");', /cannot import/);
  }
  rejects("renderer/compute/tile.ts", 'import { wasm } from "../../postprocessing";', /cannot import/);
  rejects("postprocessing/compute/tile.ts", 'import { gpu } from "../../renderer";', /cannot import/);
  rejects("postprocessing/compute/tile.ts", 'import * as THREE from "three";', /cannot import/);
  rejects("renderer/compute/nested/task.ts", "export {};", /expected a declared/);
});

test("volume methods can share field data and shaders without binding a decoder or compute backend", () => {
  const file = "renderer/volume/splat.ts";
  assert.deepEqual(checkModule(file, 'import type { Field } from "../../data"; import { Fn } from "three/tsl";'), []);
  rejects(file, 'export { sort } from "../compute/sort";', /cannot import/);
  rejects(file, 'import { wasm } from "../../postprocessing";', /cannot import/);
  rejects(file, 'import type { ParsedModel } from "../../loaders";', /cannot import/);
  rejects(file, 'import { panel } from "../../ui";', /cannot import/);
});

test("only the viewer compute composition point can bind both public factories", () => {
  const source = 'import { wasm } from "../postprocessing"; import { gpu } from "../renderer";';
  assert.deepEqual(checkModule("viewer/compute.ts", source), []);
  rejects("viewer/stage.ts", source, /cannot import/);
  rejects("viewer/compute.ts", 'import { wasm } from "../postprocessing/compute/kernel";', /cannot import/);
});

test("new functions use bounded bodies, control flow and named inputs", () => {
  const file = "viewer/example.ts";
  const body = count => "  work();\n".repeat(count);
  assert.deepEqual(checkModule(file, `function ok(a,b,c,d) {\n// note\n${body(100)}}`), []);
  rejects(file, `const long = () => {\n${body(101)}};`, /101 body lines/);
  rejects(file, "class Tool { load(a,b,c,d,e) {} }", /named input object/);
  rejects(file, "function deep(){ if(a) for(;;) while(b) if(c) if(d) work(); }", /nesting depth 5/);
  assert.deepEqual(checkModule(file, "function ok(){ if(a) for(;;) while(b) if(c) run(() => { if(d) work(); }); else if(e) stop(); }"), []);
  rejects(file, "type Data = { value: any };", /explicit any/);
  assert.deepEqual(checkModule(file, "const value = AbortSignal.any(signals);"), []);
});

test("existing function exceptions are local and cannot grow", () => {
  const file = "viewer/demo.ts";
  assert.deepEqual(checkModule(file, "function add(a,b,c,d,e,f) {}"), []);
  rejects(file, "function add(a,b,c,d,e,f,g) {}", /named input object/);
  rejects(file, "function other(a,b,c,d,e) {}", /named input object/);
});

test("meshoptimizer stays inside the geometry worker", () => {
  const source = 'import { MeshoptSimplifier } from "meshoptimizer/simplifier";';
  assert.deepEqual(checkModule("renderer/geometry/meshlets.worker.ts", source), []);
  assert.deepEqual(checkModule("renderer/geometry/page.worker.ts", source), []);
  rejects("renderer/frames/viewportRenderer.ts", source, /cannot import/);
  rejects("viewer/stage.ts", source, /cannot import/);
});

test("Geometry depends only on arrays and contracts and is consumed via data", () => {
  const planner = "data/geometry/plan.ts";
  for (const source of ["../contracts/geometryCluster", "../arrays/surface", "./local"]) {
    assert.deepEqual(checkModule(planner, `import type { Input } from "${source}";`), []);
  }
  for (const source of ["../lifecycle/cadCache", "../catalog/dataset", "../../loaders", "../../renderer",
    "../../postprocessing", "three/webgpu", "../index"]) {
    rejects(planner, `void import("${source}");`, /cannot import/);
  }
  for (const file of ["loaders/mesh/glb.ts", "renderer/geometry/draw.ts", "interaction/picking/hit.ts"]) {
    assert.deepEqual(checkModule(file, 'import type { GeometryCluster } from "../../data";'), []);
    rejects(file, 'export * from "../../data/geometry/planGeometry";', /cannot import/);
  }
  rejects("data/arrays/source.ts", 'import { planGeometry } from "../geometry/planGeometry";', /cannot import/);
});

test("only the shared contract declares GeometryCluster", () => {
  for (const code of ["type GeometryCluster = {};", "interface GeometryCluster {}", "class GeometryCluster {}"]) {
    assert.deepEqual(checkModule("data/contracts/geometryCluster.ts", code), []);
    rejects("renderer/geometry/shadow.ts", code, /shared GeometryCluster/);
  }
});


test("only the geometry worker can load the Rust spatial kernel", () => {
  const source = 'import url from "./spatial.wasm?url&inline";';
  assert.deepEqual(checkModule("renderer/geometry/meshlets.worker.ts", source), []);
  assert.deepEqual(checkModule("renderer/geometry/page.worker.ts", source), []);
  rejects("renderer/geometry/adapter.ts", source, /cannot import/);
  rejects("renderer/frames/viewportRenderer.ts", 'import url from "../geometry/spatial.wasm?url";', /cannot import/);
});

test("draw order optimization stays in the index worker", () => {
  const source = 'import { MeshoptEncoder } from "meshoptimizer/encoder";';
  assert.deepEqual(checkModule("renderer/geometry/indexOrder.worker.ts", source), []);
  rejects("renderer/frames/viewportRenderer.ts", source, /cannot import/);
  rejects("renderer/geometry/motionMeshlets.ts", source, /cannot import/);
});

test("spatial index and sources stay behind the geometry and worker boundaries", () => {
  rejects("renderer/geometry/adapter.ts", "type GeometryChunk = {};", /shared GeometryChunk/);
  rejects("data/geometry/spatialIndex.ts", 'import { Box3 } from "three/webgpu";', /cannot import/);
  rejects("renderer/frames/outputPass.ts", 'import { GeometrySources } from "../geometry/geometrySources";', /cannot import/);
  rejects("renderer/geometry/pageBody.ts", 'import { compactPage } from "./indexedPage";', /cannot import/);
  assert.deepEqual(checkModule("renderer/geometry/page.worker.ts", 'import { compactPage } from "./indexedPage";'), []);
  assert.deepEqual(checkModule("renderer/frames/geometryPass.ts", 'import { GeometrySources } from "../geometry/geometrySources";'), []);
});
