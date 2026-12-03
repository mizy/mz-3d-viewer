/** Exercise CAD preprocessing controls and saved inspection views in the WebGPU app. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";

const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const url = arg("url") ?? "http://localhost:8899/";
const file = arg("model") ?? new URL("../samples/step-sample.stp", import.meta.url).pathname;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1295, height: 888 }, reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
await page.addInitScript(() => {
  window.largeStepMainReads = 0;
  const read = File.prototype.arrayBuffer;
  File.prototype.arrayBuffer = function() {
    if (this.size >= 16 * 1024 * 1024 && /\.(stp|step)$/i.test(this.name)) window.largeStepMainReads++;
    return read.call(this);
  };
});

async function openModel() {
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.edges && document.querySelector("#progressWrap").hidden,
    null, { timeout: 240_000 });
}

async function points() {
  return page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    const canvas = stage.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const parts = new Map();
    let plane, blank;
    await stage.captureNextFrame();
    for (let row = 2; row < 14; row++) for (let column = 3; column < 13; column++) {
      const x = Math.floor(rect.left + column / 16 * rect.width);
      const y = Math.floor(rect.top + row / 16 * rect.height);
      if (document.elementFromPoint(x, y) !== canvas) continue;
      const hit = await stage.pick(x, y, { exact: true, triangle: true });
      if (!hit) { blank ??= [x, y]; continue; }
      parts.set(hit.partIndex, [x, y, hit.partIndex]);
      if (!plane && hit.face) {
        const mesh = hit.mesh, geometry = mesh.geometry;
        const offset = hit.triangleIndex * 3;
        const triangle = [0, 1, 2].map(i => mesh.getVertexPosition(geometry.index?.getX(offset + i) ?? offset + i, mesh.position.clone()));
        const normal = triangle[1].sub(triangle[0]).cross(triangle[2].sub(triangle[0])).normalize();
        if (normal.toArray().filter(n => Math.abs(n) > 0.08).length >= 2) plane = [x, y];
      }
      if (plane && blank && parts.size > 2) return { parts: [...parts.values()], plane, blank };
    }
    return { parts: [...parts.values()], plane, blank };
  });
}

async function stageState() {
  return page.evaluate(() => {
    const s = window.__mzViewer.stage;
    const { position, target, rotation, projection } = s.captureCameraView();
    return { display: s.captureInspectionDisplay(), camera: [position.toArray(), target.toArray(), rotation.toArray(), projection] };
  });
}

async function showCameraDetails() {
  if (!await page.locator("#settingsPanel[open]").count()) await openTool(page, "#sidebarToggle");
  if (!await page.locator("#cameraDetails[open]").count()) await page.locator("#cameraDetails > summary").click();
}

function compareCamera(actual, expected) {
  const [a, b] = [actual.camera.slice(0, 3).flat(), expected.camera.slice(0, 3).flat()];
  assert(a.every((value, i) => Math.abs(value - b[i]) < 1e-9), "saved camera pose");
  assert.equal(actual.camera[3], expected.camera[3]);
}

try {
  await page.goto(url);
  await openModel();
  const { parts, plane, blank } = await points();
  assert(parts.length >= 2 && plane && blank, "need two parts, an oblique CAD face and empty canvas");
  await page.mouse.click(...parts[0].slice(0, 2));
  await page.waitForFunction(() => window.__mzViewer.stage.active.selectedParts.size === 1);
  await page.keyboard.down("Shift");
  await page.mouse.click(...parts[1].slice(0, 2));
  await page.keyboard.up("Shift");
  await page.waitForFunction(() => window.__mzViewer.stage.active.selectedParts.size === 2);
  const selection = (await stageState()).display.selected;
  assert.deepEqual(selection, parts.slice(0, 2).map(part => part[2]));
  await openTool(page, "#entitiesBtn");
  assert.equal(await page.locator("#entitySelectedCount").textContent(), "已选 2 个");
  await page.locator("#ghostSelectedPartsBtn").click();
  assert.deepEqual((await stageState()).display.ghosted.toSorted((a, b) => a - b), selection.toSorted((a, b) => a - b));
  assert(await page.evaluate(() => {
    const m = window.__mzViewer.stage.active;
    return [...m.selectedParts].every(index => {
      const material = m.parts[index].mesh.material;
      return material.transparent && !material.depthWrite && material.opacity < 0.5;
    });
  }), "half-transparent materials render through the ordinary stage");
  await page.locator("#entitiesClose").click();
  await page.mouse.click(...blank, { button: "right" });
  await page.getByRole("menuitem", { name: "隐藏选中", exact: true }).click();
  assert.deepEqual((await stageState()).display.hidden.toSorted((a, b) => a - b), selection.toSorted((a, b) => a - b));
  await page.mouse.click(...blank, { button: "right" });
  await page.getByRole("menuitem", { name: "只显示选中", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => {
    const m = window.__mzViewer.stage.active;
    return m.parts.flatMap((part, i) => part.mesh.visible ? [i] : []);
  }), selection.toSorted((a, b) => a - b));
  await page.mouse.click(...blank, { button: "right" });
  await page.getByRole("menuitem", { name: "显示全部", exact: true }).click();

  const uncut = await page.evaluate(() => window.__mzViewer.stage.captureNextFrame());
  await openTool(page, "#sidebarToggle");
  await page.locator("#sectionDetails > summary").click();
  await page.locator("#sectionFromFaceBtn").click();
  await page.mouse.click(...plane);
  await page.locator("#faceSectionOffset").waitFor({ state: "visible" });
  const face = (await stageState()).display.faceSection;
  assert(face.enabled && face.offset === 0 && face.normal.filter(n => Math.abs(n) > 0.08).length >= 2);
  assert(await page.evaluate(() => {
    const s = window.__mzViewer.stage, face = s.faceSection;
    const mesh = s.active.parts[face.part].mesh;
    const world = mesh.localToWorld(mesh.position.clone().fromArray(face.point));
    return Math.abs(s.clippingGroup.clippingPlanes[0].distanceToPoint(world)) < 1e-6;
  }), "plane passes through the picked face");
  const relativeOffset = await page.locator("#faceSectionOffset").evaluate(slider => {
    const s = window.__mzViewer.stage, bounds = s.active.box;
    const plane = s.clippingGroup.clippingPlanes[0];
    const center = bounds.getCenter(plane.normal.clone());
    const size = bounds.getSize(plane.normal.clone());
    const span = size.toArray().reduce((sum, size, i) => sum + size * Math.abs(plane.normal.getComponent(i)), 0);
    slider.value = String(-100 * plane.distanceToPoint(center) / span);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    return slider.valueAsNumber / 100;
  });
  await page.locator("#faceSectionFlip").click();
  await page.locator("#sectionMode").selectOption("outline");
  const cut = await page.evaluate(() => window.__mzViewer.stage.captureNextFrame());
  assert.notEqual(cut, uncut, "the oblique section changes rendered pixels");
  if (parts[2]) await page.evaluate(index => window.__mzViewer.stage.setPartVisible(index, false), parts[2][2]);
  const before = await stageState();
  assert.equal(before.display.faceSection.offset, relativeOffset);
  assert(before.display.faceSection.reversed);
  await showCameraDetails();
  await page.locator("#viewName").fill("装配检查");
  await page.locator("#saveViewForm button").click();
  await page.getByText("已保存到此浏览器。", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.largeStepMainReads), 0, "saving reuses the large STEP digest");
  if (arg("screenshot")) await page.screenshot({ path: arg("screenshot") });

  await page.evaluate(() => {
    const s = window.__mzViewer.stage;
    s.showAllParts();
    s.toggleSelectedGhost();
    s.selectPart(null);
    s.setFaceSection(null);
    s.setSectionMode("clip");
    s.setStandardView("right", false);
  });
  await page.locator("#recallSelectionBtn").click();
  assert.deepEqual((await stageState()).display.selected, before.display.selected);
  assert.equal((await stageState()).display.faceSection, null);
  await page.locator("#recallViewBtn").click();
  const restored = await stageState();
  assert.deepEqual(restored.display, before.display);
  compareCamera(restored, before);
  await page.waitForFunction(() => navigator.serviceWorker.controller && document.querySelector("#cadEngineState").classList.contains("ok"),
    null, { timeout: 90_000 });

  await context.setOffline(true);
  await page.reload();
  await openModel();
  await showCameraDetails();
  await page.locator("#savedViews").getByRole("option", { name: "装配检查" }).waitFor({ state: "attached" });
  assert.equal(await page.evaluate(() => window.largeStepMainReads), 0, "restoring reuses the large STEP digest");
  await page.locator("#recallViewBtn").click();
  const reopened = await stageState();
  assert.deepEqual(reopened.display, before.display);
  compareCamera(reopened, before);
  assert.equal(await page.locator("#faceSectionFlip").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#sectionMode").inputValue(), "outline");
  await page.locator("#deleteViewBtn").click();
  assert.equal(await page.locator("#savedViews option").count(), 0);
  assert.deepEqual(errors, [], "browser and network errors");
  console.log("✓ canvas multi-select, batch visibility and transparency, oblique CAD section, and offline inspection view restore");
} finally {
  await browser.close();
}
