import assert from "node:assert/strict";
import { chromium } from "playwright";
import { meshHealth } from "../src/renderer/geometry/meshHealth.ts";
import { openTool } from "./viewerUi.mjs";

const faces = [
  { start: 0, count: 3, color: "body" },
  { start: 3, count: 3, color: "body" },
  { start: 6, count: 3, color: "cap" }
];
const patch = meshHealth({ part: 0, faces, positions: Float32Array.from([
  0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1
]), indices: Uint16Array.from([0, 1, 2, 1, 3, 2, 1, 0, 4]) });
assert.deepEqual(patch.groups, [[0, 1], [2]], "automatic groups share source color and a welded edge");
assert.equal(patch.open, 5);
const healthPositions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0]);
const classify = indices => meshHealth({ part: 0, faces: [], positions: healthPositions, indices: Uint16Array.from(indices) });
assert.equal(classify([0, 1, 2, 1, 0, 3, 0, 1, 4]).nonManifold, 1);
assert.equal(classify([0, 1, 2, 0, 1, 3]).winding, 1);
assert.equal(classify([0, 1, 1]).degenerate, 1);

const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6) ?? "http://localhost:8899/";
const model = process.argv.find(arg => arg.startsWith("--model="))?.slice(8);
const boxes = (offset, size = 1, other = 0) => {
  const vertices = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const faces = [[4, 3, 2, 1], [5, 6, 7, 8], [1, 2, 6, 5], [2, 3, 7, 6], [3, 4, 8, 7], [4, 1, 5, 8]];
  const mesh = (name, start, ox, yz, scale) => [
    `o ${name}`, ...vertices.map(([x, y, z]) => `v ${x * scale + ox} ${y * scale + yz} ${z * scale + yz}`),
    ...faces.map(face => "f " + face.map(index => index + start).join(" "))
  ];
  return { name: "boxes.obj", mimeType: "text/plain",
    buffer: Buffer.from([...mesh("A", 0, 0, 0, 1), ...mesh("B", 8, offset, other, size)].join("\n") + "\n") };
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1295, height: 888 }, reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });

async function load(file) {
  if (await page.locator("#settingsPanel[open]").count()) await page.locator("#sidebarClose").click();
  if (await page.evaluate(() => window.__mzViewer.stage.active !== null)) await page.locator("#brandLink").click();
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.__mzViewer.stage.active && !window.__mzViewer.stage.active.loading &&
    document.querySelector("#progressWrap").hidden, null, { timeout: 180_000 });
}

async function openChecks() {
  if (!await page.locator("#settingsPanel[open]").count()) await openTool(page, "#sidebarToggle", "click");
  if (!await page.locator("#geometryCheckPanel[open]").count()) await page.locator("#geometryCheckPanel > summary").click();
}

async function compare(fixture, expected) {
  await load(fixture);
  await openTool(page, "#entitiesBtn", "click");
  const names = page.locator("#entityList .entity-name");
  await names.filter({ hasText: /^A$/ }).click();
  await names.filter({ hasText: /^B$/ }).click({ modifiers: ["Shift"] });
  await openChecks();
  await page.locator("#checkGapBtn").click();
  await page.waitForFunction(text => document.querySelector("#partGapReading").textContent === text, expected);
  await page.locator("#sidebarClose").click();
}

try {
  await page.goto(url);
  await page.waitForFunction(() => navigator.serviceWorker.controller && window.__mzViewer?.cadEngine().status === "ready");
  const connection = await context.newCDPSession(page);
  await connection.send("Network.clearBrowserCache");
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");

  await compare(boxes(3), "最小间隙 2 文件单位");
  assert.equal(await page.locator("#partGapOverlay").getAttribute("hidden"), null);
  await openChecks();
  await page.locator("#partGapLimit").fill("2.01");
  assert.match(await page.locator("#partGapReading").textContent(), /低于允许间隙/);
  await page.locator("#sidebarClose").click();
  await compare(boxes(1), "接触");
  await compare(boxes(.5), "检测到网格干涉");
  await compare(boxes(.25, .25, .25), "检测到网格干涉");
  await compare(boxes(0), "检测到网格干涉");
  console.log("✓ offline gap witnesses, touching faces, intersecting, contained and coincident solids");

  await load({ name: "plate.obj", mimeType: "text/plain", buffer: Buffer.from("o Plate\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n") });
  await openChecks();
  await page.locator("#scanGeometryBtn").click();
  await page.waitForFunction(() => document.querySelector("#geometryCheckStatus").textContent.includes("开放边 3"));
  assert(await page.locator("#geometryIssuePart").isVisible());
  await page.locator("#geometryIssuePart").selectOption("0");
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.active.selectedPart), 0);

  await load(model ?? new URL("../samples/step/cube-10x10.stp", import.meta.url).pathname);
  await page.evaluate(() => window.__mzViewer.stage.selectPart(0));
  await openChecks();
  await page.locator("#scanGeometryBtn").click();
  await page.waitForFunction(() => document.querySelector("#geometryCheckStatus").textContent.includes("网格体检"));
  await page.locator("#autoFaceGroup").selectOption("0");
  assert(await page.evaluate(() => {
    const { stage } = window.__mzViewer, model = stage.active;
    return model.appearance.outlines.get(model.parts[0].mesh)?.marks.length > 0;
  }), "the automatic group highlights its source faces");
  console.log("✓ mesh issue navigation and automatic source face groups");
  if (model) {
    await page.locator("#geometryCheckPanel > summary").click();
    await page.evaluate(() => {
      const { stage } = window.__mzViewer, model = stage.active;
      const names = ["WJ-AE085-CIRCLE-DECO_1", "WJ-AE085-SQUARE-DECO_1"];
      const indices = names.map(name => model.parts.findIndex(part => part.mesh.name === name));
      if (indices.some(index => index < 0)) throw Error("the GT8 camera trims are missing");
      stage.restoreInspectionSelection(indices);
    });
    await openChecks();
    await page.locator("#checkGapBtn").click();
    await page.waitForFunction(() => !document.querySelector("#partGapReading").hidden);
    console.log("GT8 camera trims", await page.locator("#partGapReading").textContent());
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
