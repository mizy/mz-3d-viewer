import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

function run(...args) {
  const child = spawnSync(process.execPath, args, { stdio: ["ignore", "inherit", "inherit"] });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
function pushTrees() {
  const trees = new Set();
  for (const line of readFileSync(0, "utf8").split("\n")) {
    if (!line) continue;
    const [, oid] = line.split(" ");
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)) throw new Error("Invalid pre-push input");
    if (!/^0+$/.test(oid)) trees.add(git("rev-parse", "--verify", oid + "^{tree}"));
  }
  return trees;
}

// Read the index or the actual outgoing ref tips. Never execute scripts from a pushed tree.
const mode = process.argv[2];
if (mode && !["pre-commit", "pre-push"].includes(mode)) throw new Error("Unknown gate mode");
const trees = mode === "pre-push" ? pushTrees() : mode === "pre-commit" ? [git("write-tree")] : [];
run("--test", "--test-reporter=dot", "tests/unit/architecture.test.mjs", "tests/unit/geometryProtocol.test.mjs", "tests/unit/renderStrategy.test.mjs",
  "tests/unit/spatialKernel.test.mjs", "tests/unit/scenePages.test.mjs", "tests/unit/framePipeline.test.mjs", "tests/unit/frameBudget.test.mjs");
if (!mode) run("scripts/verify-architecture.mjs");
for (const tree of trees) {
  console.log(mode, "checking tree", tree.slice(0, 12));
  run("scripts/verify-architecture.mjs", tree);
}
