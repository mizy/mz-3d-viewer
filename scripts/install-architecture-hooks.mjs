import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Install only in this checkout's default hook directory. Never redirect existing hooks.
if (!existsSync(".git")) process.exit(0);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const configured = git("config", "--list", "--name-only").split("\n").includes("core.hookspath");
if (configured) {
  console.error("Custom core.hooksPath detected. Chain scripts/architecture-gate.mjs from your existing Git hooks.");
  process.exit(process.argv.includes("--auto") ? 0 : 1);
}
const hooks = git("rev-parse", "--git-path", "hooks");
mkdirSync(hooks, { recursive: true });
for (const name of ["pre-commit", "pre-push"]) {
  const file = path.join(hooks, name);
  const script = `#!/bin/sh
# mz-3d-viewer architecture gate
exec node scripts/architecture-gate.mjs ${name}
`;
  if (!existsSync(file)) writeFileSync(file, script, { flag: "wx", mode: 0o755 });
  else if (readFileSync(file, "utf8") !== script) {
    console.error(`Preserved existing ${file}. Add: node scripts/architecture-gate.mjs ${name} || exit 1`);
    process.exitCode = process.argv.includes("--auto") ? 0 : 1;
    continue;
  }
  chmodSync(file, 0o755);
  console.log("Architecture gate enabled:", name);
}
