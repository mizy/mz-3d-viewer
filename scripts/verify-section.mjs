/** Exercise section geometry in Chrome WebGPU, including holes, clipping and source picking. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const arg = key => process.argv.find(value => value.startsWith(`--${key}=`))?.slice(key.length + 3);
const url = arg("url") ?? "http://localhost:8899/";
const offline = process.argv.includes("--offline");
const browser = await chromium.launch({ channel: "chrome", headless: true, args: chromeGpuArgs });
const context = await browser.newContext({ viewport: { width: 1295, height: 888 },
  serviceWorkers: offline ? "allow" : "block", reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });

function fixture() {
  const lines = ["o Ring"];
  const square = length => [[-length, -length], [length, -length], [length, length], [-length, length]];
  for (const z of [-1, 1]) for (const radius of [3, 1]) {
    for (const [x, y] of square(radius)) lines.push(`v ${x} ${y} ${z}`);
  }
  for (let i = 1; i <= 4; i++) {
    const j = i % 4 + 1;
    lines.push(`f ${i} ${j} ${j + 8} ${i + 8}`, `f ${j + 4} ${i + 4} ${i + 12} ${j + 12}`,
      `f ${i + 8} ${j + 8} ${j + 12} ${i + 12}`, `f ${j} ${i} ${i + 4} ${j + 4}`);
  }
  lines.push("o Open");
  for (const z of [-1, 1]) for (const [x, y] of square(1)) lines.push(`v ${x + 6} ${y} ${z}`);
  for (let i = 17; i <= 20; i++) {
    const j = 17 + (i - 16) % 4;
    lines.push(`f ${i} ${j} ${j + 4} ${i + 4}`);
  }
  return { name: "ring-and-open-shell.obj", buffer: Buffer.from(lines.join("\n") + "\n"), mimeType: "text/plain" };
}

async function load(file) {
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.__mzViewer.stage.active && !window.__mzViewer.stage.active.loading &&
    document.querySelector("#progressWrap").hidden, null, { timeout: 180_000 });
}

async function ready() {
  await page.waitForFunction(() => {
    const s = window.__mzViewer.stage;
    return s.sectionStatus === "ready" && s.sectionDisplay.shownRevision === s.sectionRevision;
  }, null, { timeout: 30_000 });
}

async function inspectGeometry() {
  return page.evaluate(() => {
    const s = window.__mzViewer.stage, cut = s.sectionDisplay;
    const p = cut.cap.geometry.getAttribute("position");
    const v = [0, 1, 2].map(() => s.camera.position.clone());
    let area = 0;
    const planesMatch = [];
    for (let i = 0; i + 2 < p.count; i += 3) {
      for (const [j, point] of v.entries()) point.fromBufferAttribute(p, i + j);
      planesMatch.push(v.every(point => s.clippingGroup.clippingPlanes.every(plane => plane.distanceToPoint(point) >= -1e-4)));
      area += v[1].sub(v[0]).cross(v[2].sub(v[0])).length() / 2;
    }
    return { area, triangles: p.count / 3, edges: cut.curve.geometry.instanceCount,
      planesMatch: planesMatch.every(Boolean), elapsedMs: cut.elapsedMs, prepMs: cut.prepMs, residentBytes: cut.residentBytes };
  });
}

async function openSections() {
  if (!await page.locator("#settingsPanel[open]").count()) await openTool(page, "#sidebarToggle");
  if (!await page.locator("#sectionDetails[open]").count()) await page.locator("#sectionDetails > summary").click();
}

async function selectSectionMode(mode, axis) {
  await openSections();
  if (axis) {
    await page.locator("#sectionToggle").check();
    // Clearing the last axis disables sectioning and restores the default X checkbox.
    await page.locator(`#section${axis}`).check();
    for (const name of ["X", "Y", "Z"]) if (name !== axis) await page.locator(`#section${name}`).uncheck();
    const offsetId = axis === "X" ? "sectionOffset" : "sectionOffset" + axis;
    await page.locator("#" + offsetId).evaluate(input => {
      input.value = "50";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await page.locator("#sectionMode").selectOption(mode);
  await page.locator("#sidebarClose").click();
}

async function verifyRing() {
  await load(fixture());
  await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    s.setStandardView("front", false);
    await s.captureNextFrame();
  });
  await selectSectionMode("outline", "Z");
  await ready();
  const outline = await inspectGeometry();
  assert.equal(outline.triangles, 0);
  assert(outline.edges > 0);
  await selectSectionMode("fill");
  await ready();
  const cap = await inspectGeometry();
  assert(Math.abs(cap.area - 32) < 1e-4, "area equals the outer solid minus its through-hole and the open shell");
  assert.equal(cap.edges, outline.edges);
  const hits = await page.evaluate(async () => {
    const s = window.__mzViewer.stage, rect = s.renderer.domElement.getBoundingClientRect();
    const pick = async (u, v) => {
      const clip = s.camera.position.clone().set(u, v, 0).project(s.camera);
      const x = rect.left + (1 + clip.x) * rect.width / 2, y = rect.top + (1 - clip.y) * rect.height / 2;
      const hit = await s.pick(x, y, { exact: true, triangle: true });
      return hit && { name: hit.mesh.name, triangle: hit.triangleIndex, point: hit.localPoint.toArray() };
    };
    return { ring: await pick(2, 0), hole: await pick(0, 0), shell: await pick(6, 0) };
  });
  assert.equal(hits.ring?.name, "Ring");
  assert.equal(hits.ring?.triangle, null);
  assert(Math.abs(hits.ring?.point[2]) < 1e-6, "picked point lies on the numerical cap plane");
  assert.equal(hits.hole, null);
  assert.equal(hits.shell, null);
  await page.evaluate(() => {
    const s = window.__mzViewer.stage;
    s.setSections([{ axis: "x", ratio: .3, reversed: false }, { axis: "z", ratio: .5, reversed: false }]);
  });
  await ready();
  const two = await inspectGeometry();
  assert(two.planesMatch && Math.abs(two.area - 20) < 1e-4, "both planes clip the other's generated faces");
  const seam = await page.evaluate(() => {
    const geometry = window.__mzViewer.stage.sectionDisplay.curve.geometry;
    const starts = geometry.getAttribute("instanceStart"), ends = geometry.getAttribute("instanceEnd");
    let length = 0;
    for (let i = 0; i < starts.count; i++) {
      if ([starts.getX(i), starts.getZ(i), ends.getX(i), ends.getZ(i)].every(value => Math.abs(value) < 1e-6))
        length += Math.abs(starts.getY(i) - ends.getY(i));
    }
    return length;
  });
  assert(Math.abs(seam - 4) < 1e-4, `the shared seam is drawn once across both walls of the ring, got ${seam}`);
  const retained = await page.evaluate(async () => {
    const s = window.__mzViewer.stage, geometry = s.sectionDisplay.cap.geometry;
    s.setStandardView("iso", false);
    await s.captureNextFrame();
    return geometry === s.sectionDisplay.cap.geometry;
  });
  assert(retained, "camera movement reuses the section geometry");
  const saved = await page.evaluate(() => window.__mzViewer.stage.captureInspectionDisplay());
  await selectSectionMode("clip");
  await page.waitForFunction(() => window.__mzViewer.stage.sectionStatus === "idle" &&
    !window.__mzViewer.stage.sectionDisplay.root.visible && window.__mzViewer.stage.sectionDisplay.worker === null);
  await page.evaluate(view => window.__mzViewer.stage.restoreInspectionDisplay(view), saved);
  await ready();
  const restored = await inspectGeometry();
  assert.equal(restored.area, two.area, "inspection views restore the cut, its mode and filled area");
  console.log("✓ contour and cap, through-hole, open shell, exact area and source pick, two planes, reuse, restore and worker disposal");
}

async function verifyStep(file, large) {
  await page.locator("#brandLink").click();
  await load(file);
  const start = await page.evaluate(() => performance.now());
  await selectSectionMode("fill", "Y");
  await ready();
  const first = await inspectGeometry();
  assert(first.area > 0 && first.triangles > 0 && first.planesMatch);
  const end = await page.evaluate(start => performance.now() - start, start);
  if (!large) {
    await openSections();
    assert.match(await page.locator("#sectionMeasurements").textContent(), /填充面积 100 mm² · 轮廓长度 40 mm/);
    const distance = page.locator("#sectionDistanceY");
    await distance.fill("1.2345");
    await distance.press("Tab");
    await ready();
    const offset = await page.evaluate(() => window.__mzViewer.stage.sections[0].ratio * window.__mzViewer.stage.sectionTravel("y"));
    assert(Math.abs(offset - 1.2345) < 1e-8, "numeric on-axis cut uses physical units at sub-slider precision");
    await page.locator("#sidebarClose").click();
  }
  await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    for (const ratio of [.38, .43, .58, .51]) {
      s.setSections([{ axis: "y", ratio, reversed: false }]);
      if (ratio !== .51) await s.captureNextFrame();
    }
  });
  await ready();
  const last = await inspectGeometry();
  assert(last.planesMatch && last.triangles > 0);
  if (arg("screenshot") && large) {
    await openTool(page, "#sidebarToggle");
    if (!await page.locator("#sectionDetails[open]").count()) await page.locator("#sectionDetails > summary").click();
    await page.locator("#sectionMode").scrollIntoViewIfNeeded();
    await page.screenshot({ path: arg("screenshot") });
    await page.locator("#sidebarClose").click();
  }
  console.log(large ? "Real STEP section" : "STEP section", JSON.stringify({ first, last, firstElapsedMs: end }));
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  if (offline) {
    await page.waitForFunction(() => navigator.serviceWorker.controller && document.querySelector("#cadEngineState").classList.contains("ok"),
      null, { timeout: 90_000 });
    const connection = await context.newCDPSession(page);
    await connection.send("Network.clearBrowserCache");
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  }
  await verifyRing();
  await verifyStep(new URL("../samples/step/cube-10x10.stp", import.meta.url).pathname, false);
  if (arg("model")) await verifyStep(arg("model"), true);
  assert.deepEqual(errors, [], "browser and network errors");
} finally {
  await browser.close();
}
