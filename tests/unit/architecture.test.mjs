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
