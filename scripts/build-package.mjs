/**
 * Builds the publishable package into dist-lib/:
 *   index.js               the ESM entry (three is a peer dependency)
 *   index.js.map           source map
 *   types/**               .d.ts tree, entry at types/lib/index.d.ts
 *   prism/*                worker, helpers and WASM
 *
 * `npm pack` then contains exactly this directory, so `configureCadAssets` can keep its default
 * of "next to the module" and the engine still resolves for a consumer.
 */
import { spawnSync } from "node:child_process";
import { cp, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyMeshoptimizerLicense } from "./verify-meshoptimizer-license.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, "dist-lib");
const prismSource = path.join(root, "public", "wasm", "prism");
const prismFiles = await readdir(prismSource);

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} 失败，退出码 ${result.status}`);
  }
}

console.log("→ vite build（ESM，three external）");
run("pnpm", ["exec", "vite", "build", "--config", "vite.lib.config.ts"]);

console.log("→ tsc（只产出 .d.ts）");
run("pnpm", ["exec", "tsc", "-p", "tsconfig.lib.json"]);

console.log("→ 复制 Prism 资源与第三方许可");
await cp(path.join(root, "public", "licenses"), path.join(out, "licenses"), { recursive: true });
await verifyMeshoptimizerLicense(root, out);
await cp(path.join(root, "node_modules", "three", "LICENSE"), path.join(out, "LICENSE.three.txt"));
await cp(prismSource, path.join(out, "prism"), { recursive: true });

const entries = await readdir(out, { recursive: true });
let bytes = 0;
for (const entry of entries) {
  const info = await stat(path.join(out, entry));
  if (info.isFile()) bytes += info.size;
}
const missing = ["data.js", "types/lib/data.d.ts", "index.js", "index.js.map", "types/lib/index.d.ts", "renderer.js", "types/lib/renderer.d.ts", "LICENSE.three.txt", ...prismFiles.map((file) => path.join("prism", file))]
  .filter((file) => !entries.includes(file.replaceAll("\\", "/")));
if (missing.length > 0) {
  throw new Error(`产物缺少：${missing.join(", ")}`);
}
console.log(`✓ dist-lib 就绪：${entries.length} 项，${(bytes / 1024 / 1024).toFixed(2)}MB`);
