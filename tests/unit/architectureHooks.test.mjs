import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { groups } from "../../scripts/architecture-rules.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("installed hooks validate the index and each outgoing tree independently of working edits", t => {
  const cwd = mkdtempSync(path.join(tmpdir(), "mz-gate-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  for (const key of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) delete env[key];
  function run(command, args, input = "", failure) {
    const result = spawnSync(command, args, { cwd, env, encoding: "utf8", input });
    const output = result.stdout + result.stderr;
    if (failure) {
      assert.notEqual(result.status, 0, output);
      assert.match(output, failure);
    } else assert.equal(result.status, 0, output);
    return result.stdout.trim();
  }
  const git = (...args) => run("git", args);
  git("init", "-q");
  for (const file of ["scripts/install-architecture-hooks.mjs", "scripts/architecture-gate.mjs",
    "scripts/architecture-rules.mjs", "scripts/function-budgets.mjs", "scripts/verify-architecture.mjs",
    "tests/unit/architecture.test.mjs", "tests/unit/geometryProtocol.test.mjs", "tests/unit/renderStrategy.test.mjs",
    "tests/unit/frameBudget.test.mjs", "src/renderer/frames/frameBudget.ts",
    "tests/unit/framePipeline.test.mjs", "src/renderer/frames/framePipeline.ts", "src/renderer/frames/framePlan.ts",
    "tests/unit/scenePages.test.mjs", "src/renderer/geometry/pageQueue.ts", "src/renderer/geometry/pageResidency.ts",
    "src/data/geometry/spatialIndex.ts", "src/data/geometry/geometrySource.ts", "src/renderer/geometry/indexedPage.ts",
    "src/renderer/geometry/bufferPages.ts", "src/renderer/geometry/sceneBudget.ts",
    "tests/unit/spatialKernel.test.mjs", "src/renderer/geometry/spatial.wasm",
    "src/renderer/frames/renderStrategy.ts", "src/renderer/frames/navigationQuality.ts", "src/renderer/frames/frameTiming.ts",
    "src/data/geometry/planGeometry.ts", "src/data/contracts/geometryCluster.ts",
    "src/data/geometry/prepareGeometry.ts", "src/data/geometry/triangleViews.ts"]) {
    cpSync(path.join(root, file), path.join(cwd, file));
  }
  symlinkSync(path.join(root, "node_modules"), path.join(cwd, "node_modules"), "junction");
  const install = () => run(process.execPath, ["scripts/install-architecture-hooks.mjs"]);
  install();
  install();
  for (const [domain, responsibilities] of Object.entries(groups)) {
    for (const group of responsibilities) {
      const dir = path.join(cwd, "src", domain, group);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "fixture.ts"), "export {};");
    }
  }
  mkdirSync(path.join(cwd, "public/wasm/prism"), { recursive: true });
  writeFileSync(path.join(cwd, "public/wasm/prism/step-worker.js"), "");
  git("add", "src", "public");
  const valid = git("write-tree");
  writeFileSync(path.join(cwd, "scripts/step-worker.js"), "");
  git("add", "scripts/step-worker.js");
  run(".git/hooks/pre-commit", [], "", /single Prism STEP worker/);
  git("rm", "--cached", "-q", "scripts/step-worker.js");
  const file = path.join(cwd, "src/data/arrays/fixture.ts");
  writeFileSync(file, 'import { draw } from "../../renderer";');
  run(".git/hooks/pre-commit", []);
  git("add", "src");
  const invalid = git("write-tree");
  writeFileSync(file, "export {};");
  run(".git/hooks/pre-commit", [], "", /cannot import/);
  git("add", "src");
  const update = (name, id) => `refs/heads/${name} ${id} refs/heads/${name} ${"0".repeat(id.length)}\n`;
  run(".git/hooks/pre-push", [], update("clean", valid) + update("bad", invalid), /cannot import/);
  run(".git/hooks/pre-push", [], update("clean", valid));
  writeFileSync(file, "work();\n".repeat(501));
  git("add", "src");
  run(".git/hooks/pre-commit", [], "", /exceed 500/);
  run(".git/hooks/pre-push", [], update("big", git("write-tree")), /exceed 500/);
  const hook = path.join(cwd, ".git/hooks/pre-commit");
  writeFileSync(hook, "# existing hook");
  run(process.execPath, ["scripts/install-architecture-hooks.mjs"], "", /Preserved existing/);
  assert.equal(readFileSync(hook, "utf8"), "# existing hook");
});
