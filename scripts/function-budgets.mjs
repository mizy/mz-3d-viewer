// Existing outliers may shrink. Remove each exception when it reaches the default.
const legacy = new Map([
  ["data/arrays/explodeLayout.ts#chooseOffset", { params: 6 }],
  ["data/arrays/explodeLayout.ts#shiftedOverlap", { params: 5 }],
  ["renderer/frames/inspectionOutline.ts#setRenderObjectFunction", { params: 9 }],
  ["renderer/geometry/buildEdges.ts#createEdges", { depth: 5 }],
  ["renderer/geometry/cadEdges.ts#toggleBoundary", { params: 6 }],
  ["renderer/geometry/cadSurfaceBatches.ts#append", { depth: 5 }],
  ["renderer/geometry/sectionCut.ts#appendTriangle", { params: 5 }],
  ["renderer/geometry/sectionDisplay.ts#collectParts", { depth: 5 }],
  ["renderer/geometry/sectionDisplay.ts#pick", { params: 5 }],
  ["ui/app.ts#createApp", { lines: 501 }],
  ["ui/contextMenu.ts#createContextMenu", { lines: 166 }],
  ["ui/geometryChecks.ts#createGeometryChecks", { lines: 131 }],
  ["ui/inspection.ts#createInspection", { lines: 184 }],
  ["ui/modelPanel.ts#createModelPanel", { lines: 101 }],
  ["ui/printability.ts#createPrintability", { lines: 105 }],
  ["ui/sections.ts#createSections", { lines: 145 }],
  ["viewer/demo.ts#add", { params: 6 }],
  ["viewer/printability/voxel.ts#collectRowCrossings", { params: 5 }],
  ["viewer/printability/voxel.ts#edt1d", { params: 5 }],
  ["viewer/printability/voxel.ts#fillRowSpan", { params: 5 }],
  ["viewer/printability/voxel.ts#marchToExit", { params: 8 }],
  ["viewer/printability/voxel.ts#pointDistanceSq", { params: 12 }],
  ["viewer/printability/voxel.ts#rasterizeSurface", { depth: 5 }],
  ["viewer/printability/voxel.ts#sampleThicknessRays", { params: 5 }]
]);

// Count control flow per function. Nested callbacks start their own depth and parameter budget.
export function functionBudgets(file, code, report) {
  const stack = [];
  const used = new Set();
  const labels = new WeakMap();
  const alternatives = new WeakSet();
  const current = () => stack.at(-1);
  function enter(node) {
    const name = node.id?.name ?? labels.get(node) ?? "<anonymous>";
    const lines = node.body ? code.slice(node.body.start, node.body.end).split("\n")
      .filter(line => !/^\s*(?:$|\/\/|\/\*|\*|[{}]\s*$)/.test(line)).length : 0;
    stack.push({ node, name, lines, params: node.params.length, depth: 0, peak: 0 });
  }
  function exit() {
    const { node, name, lines, params, peak } = stack.pop();
    if (lines <= 100 && peak <= 4 && params <= 4) return;
    const key = file + "#" + name;
    const limit = !used.has(key) && legacy.get(key) || {};
    used.add(key);
    if (lines > (limit.lines ?? 100)) report(node, `${name}: ${lines} body lines, extract a function (max ${limit.lines ?? 100})`);
    if (peak > (limit.depth ?? 4)) report(node, `${name}: nesting depth ${peak} exceeds ${limit.depth ?? 4}`);
    if (params > (limit.params ?? 4)) report(node, `${name}: ${params} parameters, use a named input object`);
  }
  function nest(node) {
    if (node.alternate?.type === "IfStatement") alternatives.add(node.alternate);
    if (alternatives.has(node)) return;
    const frame = current();
    if (frame) frame.peak = Math.max(frame.peak, ++frame.depth);
  }
  function unnest(node) {
    if (alternatives.has(node)) return;
    if (current()) current().depth--;
  }
  const visitor = { TSAnyKeyword: node => report(node, "avoid explicit any") };
  function pair(types, start, end) {
    for (const type of types) {
      visitor[type] = start;
      visitor[type + ":exit"] = end;
    }
  }
  visitor.VariableDeclarator = node => { if (node.init) labels.set(node.init, node.id.name); };
  visitor.MethodDefinition = visitor.Property = node => labels.set(node.value, node.key.name);
  visitor.CallExpression = node => {
    for (const arg of node.arguments) labels.set(arg, node.callee.property?.name ?? node.callee.name);
  };
  pair(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"], enter, exit);
  pair(["IfStatement", "ForStatement", "ForInStatement", "ForOfStatement", "WhileStatement",
    "DoWhileStatement", "SwitchStatement", "TryStatement"], nest, unnest);
  return visitor;
}
