import { posix as path } from "node:path";
import { parseSync, Visitor } from "oxc-parser";

export const groups = {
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
  pwa: [],
  viewer: ["data", "interaction", "loaders", "renderer"],
  ui: ["viewer", "data", "interaction", "loaders", "renderer", "postprocessing", "pwa"],
  lib: ["viewer", "data", "interaction", "loaders", "renderer", "postprocessing"],
  "main.ts": ["viewer", "ui", "renderer", "loaders", "pwa"]
};

// Ratchet down the two existing composition roots as responsibilities move out.
const budgets = new Map([["viewer/stage.ts", 845], ["ui/app.ts", 633]]);
const isEntry = file => file.endsWith("/index.ts") && file.split("/").length === 2 || file === "loaders/cpu.ts";
// The grouped Stage API is the application entry. Keep flat methods for compatibility only.
const legacyStageMethods = new Set([
  "addModel", "appendCadParts", "finishCadImport", "setBytes", "setSourceUnit", "applySourceUnit",
  "removeModel", "setActive", "setVisible", "isVisible", "setPickMode", "selectPart", "selectHit",
  "togglePartSelection", "selectRegion", "partsAt", "setHoveredSurface", "setActiveMaterial",
  "setMaterialPreset", "showAutoFaceGroup", "pick", "locateAnchor", "setPartVisible", "setAssemblyVisible",
  "applyVisibility", "isolatePart", "hideSelectedParts", "isolateSelectedParts", "toggleSelectedGhost",
  "showAllParts", "showAllModels", "setDisplayStyle", "setEdgeWidth", "setExplode", "restoreExplode",
  "setGridVisible", "setEnvironment", "setScenePreset", "setTransparencyMode", "setController", "setSections",
  "sectionTravel", "setSectionMode", "setFaceSection", "placeFaceSection", "captureInspectionDisplay",
  "restoreInspectionSelection", "restoreInspectionDisplay", "fitToActive", "fitToScene", "setLightBackground",
  "fitToPart", "setStandardView", "setViewDirection", "captureCameraView", "restoreCameraView",
  "setProjection", "rotateView", "setGraphicsMode"
]);

function memberName(node) {
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "Literal") return node.value;
  return undefined;
}

function isStageReceiver(node) {
  return node?.type === "Identifier" && node.name === "stage" ||
    node?.type === "MemberExpression" && memberName(node.property) === "stage";
}

function allowsPackage(file, specifier) {
  const [domain, group, leaf] = file.split("/");
  if (specifier === "saxes") return domain === "loaders" && group === "results";
  if (specifier === "three-mesh-bvh") return file === "renderer/geometry/partGap.ts";
  if (!/^three(?:\/|$)/.test(specifier)) return false;
  return ["renderer", "viewer", "ui", "lib"].includes(domain) ||
    domain === "interaction" && group === "navigation" ||
    domain === "loaders" && group === "mesh" &&
      ["obj.ts", "gltf.ts", "three-mf.ts", "companions.ts", "types.ts"].includes(leaf);
}

function allowsImport(file, specifier, node) {
  const domain = file.split("/")[0];
  if (!specifier.startsWith(".")) return allowsPackage(file, specifier);
  const target = path.join(path.dirname(file), specifier);
  if (file === "ui/app.ts" && target === "../samples/pressure/plate.vtp?raw") return true;
  const [owner] = target.split("/");
  if (owner === domain) return !isEntry(file) || target !== domain;
  if (isEntry(file) && domain !== "lib") return false;
  if (target !== owner && target !== "loaders/cpu") return false;
  // The render adapter only needs the scene codec's result contract.
  if (domain === "renderer" && target === "loaders") {
    return node.type === "ImportDeclaration" && node.importKind === "type" &&
      node.specifiers.every(item => item.imported?.name === "ParsedModel");
  }
  return dependencies[domain].includes(owner);
}

export function checkModule(file, code) {
  const [domain, group, leaf, extra] = file.split("/");
  const failures = [];
  if (!Object.hasOwn(dependencies, domain) || (!group && file !== "main.ts")) return [`Undeclared source owner: ${file}`];
  if (groups[domain] && !isEntry(file) && (!groups[domain].includes(group) || !leaf || extra)) {
    failures.push(`${file}: expected a declared domain/responsibility/implementation`);
  }
  const size = code.split("\n").filter(line => line.trim()).length;
  const budget = budgets.get(file) ?? 500;
  if (size > budget) failures.push(`${file}: ${size} nonblank lines exceed ${budget}, extract a responsibility`);
  const ast = parseSync(file, code);
  if (ast.errors.length) return [...failures, `${file}: ${ast.errors[0].message}`];
  function report(node, message) {
    failures.push(`${file}:${code.slice(0, node.start).split("\n").length} ${message}`);
  }
  function checkSource(node) {
    if (!node.source) return;
    const specifier = node.source.value;
    if (typeof specifier !== "string") report(node, "use a literal module path");
    else if (!allowsImport(file, specifier, node)) report(node, `cannot import ${specifier}, check direction and public entry`);
  }
  if (isEntry(file) && domain !== "lib") {
    for (const node of ast.program.body) {
      if (node.type !== "ExportNamedDeclaration" || !node.source?.value.startsWith("./")) {
        report(node, "domain entries must explicitly re-export named local contracts");
      }
    }
  }
  new Visitor({
    ImportDeclaration: checkSource,
    ExportNamedDeclaration: checkSource,
    ExportAllDeclaration: checkSource,
    ImportExpression: checkSource,
    TSImportType: checkSource,
    TSImportEqualsDeclaration(node) { report(node, "use ES imports"); },
    CallExpression(node) {
      const callee = node.callee;
      if (callee.name === "require") report(node, "use ES imports");
      if (domain === "ui" && callee.type === "MemberExpression" && isStageReceiver(callee.object) &&
        legacyStageMethods.has(memberName(callee.property))) {
        report(node, "use a grouped Stage API");
      }
      if (callee.type === "MemberExpression" && ["window", "document", "globalThis"].includes(callee.object.name) &&
        (callee.property.name ?? callee.property.value) === "dispatchEvent") {
        report(node, "use a scoped subscription instead of global dispatchEvent");
      }
    },
    NewExpression(node) {
      const [url, base] = node.arguments;
      const name = node.callee.name ?? node.callee.property?.name;
      if (name === "Worker" || name === "SharedWorker") {
        const packagedCad = file === "loaders/cad/step.ts" && url?.callee?.name === "cadAssetUrl";
        if (!packagedCad && !(url?.type === "NewExpression" && url.callee.name === "URL" &&
          url.arguments[0]?.type === "Literal" && url.arguments[1] &&
          code.slice(url.arguments[1].start, url.arguments[1].end) === "import.meta.url")) {
          report(node, "create workers through a local module URL in the owning domain");
        }
      }
      if (name === "CustomEvent" || name === "BroadcastChannel") {
        report(node, "use a typed scoped subscription for module notifications");
      }
      if (name === "URL" && base && code.slice(base.start, base.end) === "import.meta.url") {
        if (url.type === "Literal") checkSource({ ...node, source: url });
        else if (file !== "loaders/cad/cadAssets.ts") report(node, "use a literal asset path");
      }
    }
  }).visit(ast.program);
  return failures;
}
