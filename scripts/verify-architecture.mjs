// Enforce the domain -> responsibility -> implementation layout and the import graph.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync, Visitor } from "oxc-parser";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const groups = {
  loaders: ["cad", "results", "mesh", "files"],
  data: ["catalog", "arrays", "lifecycle"],
  renderer: ["geometry", "fields", "frames"],
  interaction: ["navigation", "picking", "inspection"],
  postprocessing: ["fields", "derivedGeometry", "presentation"],
  pwa: ["appEngine", "preferences"]
};
const dependencies = {
  loaders: ["data", "postprocessing"], // The VTP worker can prepare display arrays before transfer.
  data: [],
  renderer: ["data", "postprocessing"],
  interaction: ["data"],
  postprocessing: ["data"],
  pwa: []
};
const failures = [];
let count = 0;

function checkModule(file, code) {
  const [domain, group, leaf, extra] = file.split(path.sep);
  if (!groups[domain].includes(group) || !leaf || extra) {
    failures.push(`${file}: expected a declared domain/responsibility/implementation`);
    return;
  }
  const ast = parseSync(file, code);
  if (ast.errors.length) throw new Error(`Cannot parse ${file}: ${ast.errors[0].message}`);
  // These adapters still decode rich scene formats through Three. STL, CAD and results decode to CPU data.
  const sceneCodec = domain === "loaders" && group === "mesh" &&
    ["obj.ts", "gltf.ts", "three-mf.ts", "companions.ts", "types.ts"].includes(leaf);
  function check(node, specifier, typeOnly = false) {
    if (!specifier.startsWith(".")) {
      const external = specifier === "saxes" && domain === "loaders" && group === "results" ||
        specifier === "three-mesh-bvh" && domain === "renderer" && leaf === "partGap.ts" ||
        /^three(?:\/|$)/.test(specifier) && (domain === "renderer" ||
          domain === "interaction" && group === "navigation" || sceneCodec);
      if (external) return;
    } else {
      const target = path.normalize(path.join(path.dirname(file), specifier));
      const [owner] = target.split(path.sep);
      if (owner === domain || dependencies[domain].includes(owner)) return;
      // Three-based mesh codecs and the render adapter share the existing SDK scene result type.
      if (typeOnly && domain === "renderer" && target === path.join("loaders", "mesh", "types")) return;
    }
    const line = code.slice(0, node.start).split("\n").length;
    failures.push(`${file}:${line} cannot import ${specifier}`);
  }
  const checkSource = node => {
    if (node.source) check(node, node.source.value, node.importKind === "type" || node.exportKind === "type");
  };
  new Visitor({
    ImportDeclaration: checkSource,
    ExportNamedDeclaration: checkSource,
    ExportAllDeclaration: checkSource,
    ImportExpression(node) {
      if (node.source.type === "Literal") check(node, node.source.value);
    },
    NewExpression(node) {
      const [url, base] = node.arguments;
      if (node.callee.name === "URL" && url?.type === "Literal" && base && code.slice(base.start, base.end) === "import.meta.url") {
        check(node, url.value);
      }
    }
  }).visit(ast.program);
}

// SDK entries, DOM bindings and scene composition are the outer shells.
for (const entry of await readdir(src, { withFileTypes: true })) {
  if (entry.isDirectory() && !(entry.name in groups) && !["lib", "ui", "viewer"].includes(entry.name)) {
    failures.push(`Undeclared source owner: ${entry.name}`);
  }
}
for (const domain of Object.keys(groups)) {
  const entries = await readdir(path.join(src, domain), { recursive: true });
  for (const group of groups[domain]) {
    if (!entries.some(entry => entry.startsWith(group + path.sep) && /\.(ts|js)$/.test(entry))) {
      failures.push(`Missing implementation in ${domain}/${group}`);
    }
  }
  for (const entry of entries.filter(name => /\.(ts|js)$/.test(name))) {
    const file = path.join(domain, entry);
    checkModule(file, await readFile(path.join(src, file), "utf8"));
    count++;
  }
}
if (failures.length) throw new Error(failures.join("\n"));
console.log(`✓ six domains: three-level layout and dependency boundaries (${count} source files)`);
