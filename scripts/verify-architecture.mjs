import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkModule, groups } from "./architecture-rules.mjs";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const files = (await readdir(src, { recursive: true }))
  .filter(name => /\.[cm]?[jt]sx?$/.test(name))
  .map(file => file.split(path.sep).join("/"));
const failures = [];
for (const [domain, responsibilities] of Object.entries(groups)) {
  for (const group of responsibilities) {
    if (!files.some(file => file.startsWith(domain + "/" + group + "/"))) {
      failures.push(`Missing implementation in ${domain}/${group}`);
    }
  }
}
for (const file of files) {
  failures.push(...checkModule(file, await readFile(path.join(src, file), "utf8")));
}
if (failures.length) throw new Error(failures.join("\n"));
console.log(`✓ Architecture, public entries, communication and size budgets (${files.length} source files)`);
