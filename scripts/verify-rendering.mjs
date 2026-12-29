/** Browser checks for the P2 field and P3 reconstruction using the actual viewer, shaders and frame loop. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";
import { openTool } from "./viewerUi.mjs";

const url = process.argv[2] ?? "http://localhost:8901/";
const dpr = process.env.RENDER_DPR === "2" ? 2 : 1;
const browser = await chromium.launch({ channel: "chrome", args: chromeGpuArgs });
const page = await browser.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: dpr, serviceWorkers: "block" });
page.setDefaultTimeout(10000);
const errors = [];
page.on("console", m => {
  if (m.type() === "error" || /GPUValidationError|uncaptured|invalid shader/i.test(m.text())) errors.push(m.text().slice(0, 300));
});
page.on("pageerror", e => errors.push(e.message));
page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
page.on("requestfailed", r => { if (!r.failure()?.errorText.includes("ABORTED")) errors.push(r.url()); });

async function snapshot(name) {
  const png = await page.evaluate(() => window.__mzViewer.stage.captureNextFrame());
  if (process.env.RENDER_SHOTS) await writeFile(process.env.RENDER_SHOTS + "/" + name + ".png", Buffer.from(png.split(",")[1], "base64"));
  return png;
}

async function verifyField() {
  const cancelled = await page.evaluate(async () => {
    const { volume } = window.__mzViewer.stage;
    const loading = volume.showVortex();
    volume.clear();
    return loading.then(() => "unexpected", error => error.name);
  });
  assert.equal(cancelled, "AbortError");
  await page.click("#vortexDemoBtn");
  await page.waitForFunction(() => window.__mzViewer.stage.graphicsFrame?.volume === "gaussian");
  assert.equal(await page.isVisible("#dropHint"), false);
  await openTool(page, "#sidebarToggle");
  const first = await snapshot("gaussian");
  assert(first.length > 30000, "empty Gaussian frame");
  await page.selectOption("#volumeMethod", "ray-marching");
  const second = await snapshot("ray");
  const field = await page.evaluate(() => window.__mzViewer.stage.graphicsFrame.load);
  assert.equal(field.trackedPages, 1);
  assert(field.residentBytes > 128 ** 3 * 4, "voxel and Gaussian resources share the page budget");
  assert(second.length > 30000 && second !== first, "empty or identical ray frame");
  const cut = await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    s.section.set([{ axis: "z", ratio: 0, reversed: false }]);
    const result = await s.captureNextFrame();
    s.section.clear();
    return result;
  });
  assert(cut.length < second.length / 3, "standalone field ignores the axial cut");
  await page.click("#volumePlay");
  await page.waitForFunction(() => window.__mzViewer.stage.volume.time > 0.1);
  await page.click("#volumePlay");
  await page.fill("#volumeTime", "4.5");
  await page.fill("#volumeDensity", "0.65");
  await page.selectOption("#volumeMethod", "gaussian");
  const settings = await page.evaluate(() => {
    const v = window.__mzViewer.stage.volume;
    return [v.time, v.density, v.method, v.playing];
  });
  assert.deepEqual(settings, [4.5, 0.65, "gaussian", false]);
  await page.selectOption("#volumeMethod", "off");
  await page.waitForFunction(() => !window.__mzViewer.stage.graphicsFrame.volume);
  const calls = () => page.evaluate(() => window.__mzViewer.stage.renderer.info.render.calls);
  const idle = await calls();
  await page.waitForTimeout(240);
  assert.equal(await calls(), idle, "hidden volume continued drawing");
  await page.selectOption("#volumeMethod", "gaussian");
  await page.click("#volumeClear");
  await page.click("#sidebarClose");
  await page.waitForSelector("#dropHint");
  const cleared = await page.evaluate(() => window.__mzViewer.stage.graphicsFrame.load);
  assert.equal(cleared.trackedPages, 0);
  assert.equal(cleared.residentBytes, 0);
  console.log("✓ field generation, cancellation, time, switching, density and idle");
}

async function verifyDepth() {
  await page.locator("#fileInput").setInputFiles(new URL("../samples/gltf/Box.glb", import.meta.url).pathname);
  await page.waitForFunction(() => window.__mzViewer.stage.active && !window.__mzViewer.stage.active.loading);
  await page.waitForTimeout(400);
  for (const method of ["gaussian", "ray-marching"]) {
    const depth = await page.evaluate(async method => {
      const s = window.__mzViewer.stage;
      const box = s.active.box;
      const center = box.getCenter(box.min.clone()).toArray();
      const size = Math.min(...box.getSize(box.min.clone()).toArray());
      await s.volume.showVortex({ method, center, size: size * 0.55 });
      s.volume.setDensity(0);
      const empty = await s.captureNextFrame();
      s.volume.setDensity(1);
      const occluded = await s.captureNextFrame();
      await s.volume.showVortex({ method, center, size: size * 1.7 });
      const mixed = await s.captureNextFrame();
      return { hidden: empty === occluded, mixed: mixed !== empty, pixels: mixed.length };
    }, method);
    console.log(method, depth);
    assert(depth.hidden && depth.mixed, "opaque cube depth must occlude the enclosed field only");
    await snapshot("mixed-" + method);
    const clip = await page.evaluate(async () => {
      const s = window.__mzViewer.stage;
      const box = s.active.box;
      const size = box.max.x - box.min.x;
      const center = box.getCenter(box.min.clone()).toArray();
      center[0] += size * 0.6;
      await s.volume.showVortex({ center, size: size * 0.7 });
      s.section.set([{ axis: "x", ratio: 0, reversed: false }]);
      const clipped = await s.captureNextFrame();
      s.volume.setDensity(0);
      const empty = await s.captureNextFrame();
      s.volume.setDensity(1);
      s.section.clear();
      return clipped === empty;
    });
    assert(clip, "a cut outside the entire field must leave no fragments");
  }
  await page.evaluate(() => window.__mzViewer.stage.volume.clear());
  console.log("✓ mesh occlusion, shared cutting planes and mixed rendering");
}

async function verifyTemporalMotion() {
  await openTool(page, "#sidebarToggle");
  await page.click("#graphicsDetails summary");
  await page.selectOption("#graphicsMode", "performance");
  await page.selectOption("#reconstruction", "taau");
  await page.click("#sidebarClose");
  const history = await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    const modes = [];
    for (let i = 0; i < 9; i++) {
      s.view.rotate(0.02, 0.002);
      await new Promise(requestAnimationFrame);
      modes.push(s.graphicsFrame.reconstruction);
      if (s.camera.view?.enabled) throw Error("temporal jitter leaked into navigation");
    }
    await s.captureNextFrame();
    const full = s.graphicsFrame.reconstruction;
    s.view.setGraphicsMode("auto");
    s.view.fit(false);
    return { modes, full };
  });
  assert(history.modes.filter(m => m === "taau").length >= 5, JSON.stringify(history));
  assert.equal(history.full, "native");
  await page.waitForFunction(async () => {
    const s = window.__mzViewer.stage;
    const start = s.graphicsFrame;
    await new Promise(resolve => setTimeout(resolve, 100));
    return start === s.graphicsFrame;
  });
  console.log("✓ temporal reconstruction during rotation and native capture");
}

async function measure(method, reconstruction) {
  const result = await page.evaluate(async ({ method, reconstruction, dpr }) => {
    const s = window.__mzViewer.stage;
    s.view.setReconstruction(reconstruction);
    if (method !== "mesh") {
      s.models.clear();
      await s.volume.showVortex({ method });
      s.view.fit(false);
    }
    await s.captureNextFrame();
    const camera = s.camera;
    // Depth fitting may update Z even at the same zoom. Jitter only moves the screen-space origin.
    const projection = () => camera.projectionMatrix.elements.filter((_, i) => i !== 10 && i !== 14);
    const matrix = projection();
    const reduced = reconstruction !== "native";
    const times = [];
    let frame, png;
    for (let i = -4; i < 17; i++) {
      const start = performance.now();
      frame = s.drawFrame(reduced, dpr * (reduced ? 0.625 : 1), true, reduced ? "pixels" : "full");
      if (i === 16) png = s.renderer.domElement.toDataURL();
      await s.renderer.backend.device.queue.onSubmittedWorkDone();
      if (i >= 0 && i < 16) times.push(performance.now() - start);
    }
    if (projection().some((value, i) => Math.abs(value - matrix[i]) > 1e-12) || camera.view?.enabled) {
      throw Error(method + "/" + reconstruction + " camera jitter escaped the pass");
    }
    return { frame, png, times };
  }, { method, reconstruction, dpr });
  const { frame, png } = result;
  const expected = method !== "mesh" && reconstruction === "taau" ? "fsr1" : reconstruction;
  assert.equal(frame.reconstruction, expected);
  assert.deepEqual([frame.outputWidth, frame.outputHeight], [960 * dpr, 640 * dpr]);
  assert.deepEqual([frame.width, frame.height], expected === "native" ? [960 * dpr, 640 * dpr] : [600 * dpr, 400 * dpr]);
  assert(png.length > 20000);
  if (process.env.RENDER_SHOTS) await writeFile(process.env.RENDER_SHOTS + "/" + method + "-" + reconstruction + ".png",
    Buffer.from(png.split(",")[1], "base64"));
  if (process.env.RENDER_SHOTS) await writeFile(process.env.RENDER_SHOTS + "/" + method + "-" + reconstruction + ".json",
    JSON.stringify({ method, reconstruction, frame, times: result.times }));
  const sorted = result.times.sort((a, b) => a - b);
  const median = (sorted[7] + sorted[8]) / 2;
  console.log(method, reconstruction, "→", expected, median.toFixed(2), "ms");
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  await verifyField();
  await verifyDepth();
  await verifyTemporalMotion();
  for (const method of ["mesh", "gaussian", "ray-marching"]) {
    for (const reconstruction of ["native", "fsr1", "taau"]) await measure(method, reconstruction);
  }
  await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    s.volume.clear();
    await s.captureNextFrame();
    if (s.volume.visible || s.graphicsFrame.volume || s.graphicsFrame.reconstruction !== "native") throw Error("leaked field");
  });
  assert.deepEqual(errors, []);
} finally {
  if (errors.length) console.error(errors.slice(0, 4));
  await browser.close();
}
