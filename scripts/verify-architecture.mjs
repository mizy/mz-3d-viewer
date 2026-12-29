import { execFileSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkModule, groups } from "./architecture-rules.mjs";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const source = /\.[cm]?[jt]sx?$/;

// Read blobs directly so unstaged edits, ignored files and export-ignore cannot mask violations.
function readTree(tree) {
  if (!/^[a-f0-9]{40,64}$/.test(tree)) throw new Error("Invalid tree ID");
  const listing = execFileSync("git", ["ls-tree", "-rz", tree, "--", "src/"], { encoding: "utf8" });
  const files = new Map();
  for (const entry of listing.split("\0")) {
    const tab = entry.indexOf("\t");
    const name = entry.slice(tab + 1).slice("src/".length);
    if (!source.test(name)) continue;
    const [mode, type, oid] = entry.slice(0, tab).split(" ");
    if (type !== "blob" || mode === "120000") throw new Error("Expected regular source: " + name);
    files.set(name, oid);
  }
  const input = [...files.values()].map(id => id + "\n").join("");
  const blobs = execFileSync("git", ["cat-file", "--batch"], { input, maxBuffer: 64 * 1024 * 1024 });
  let offset = 0;
  for (const [file, oid] of files) {
    const start = blobs.indexOf(10, offset) + 1;
    const [id, type, size] = blobs.toString("ascii", offset, start - 1).split(" ");
    if (id !== oid || type !== "blob") throw new Error("Missing source: " + file);
    files.set(file, blobs.toString("utf8", start, start + Number(size)));
    offset = start + Number(size) + 1;
  }
  return files;
}

const snapshot = process.argv[2] ? readTree(process.argv[2]) : null;
const files = snapshot ? [...snapshot.keys()] : (await readdir(src, { recursive: true }))
  .filter(name => source.test(name))
  .map(file => file.split(path.sep).join("/"));
const failures = [];

// Inspect paths only. Never load binary assets from the index or outgoing tree.
const workers = process.argv[2]
  ? execFileSync("git", ["ls-tree", "-rz", "--name-only", process.argv[2], "--", "public/", "scripts/"],
      { encoding: "utf8" }).split("\0")
  : (await Promise.all(["public", "scripts"].map(async dir =>
      (await readdir(new URL("../" + dir + "/", import.meta.url), { recursive: true }))
        .map(file => dir + "/" + file.split(path.sep).join("/"))))).flat();
const cadWorkers = workers.filter(name => name.endsWith("/step-worker.js"));
if (cadWorkers.length !== 1 || cadWorkers[0] !== "public/wasm/prism/step-worker.js") {
  failures.push("Expected a single Prism STEP worker shared by the app and SDK");
}
for (const [domain, responsibilities] of Object.entries(groups)) {
  for (const group of responsibilities) {
    if (!files.some(file => file.startsWith(domain + "/" + group + "/"))) {
      failures.push(`Missing implementation in ${domain}/${group}`);
    }
  }
}
for (const file of files) {
  failures.push(...checkModule(file, snapshot ? snapshot.get(file) : await readFile(path.join(src, file), "utf8")));
}
if (failures.length) throw new Error(failures.join("\n"));
console.log(`✓ Architecture, public entries, communication and size budgets (${files.length} source files)`);
