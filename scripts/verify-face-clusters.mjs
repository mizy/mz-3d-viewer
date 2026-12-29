import { checkMotion } from "./check-motion.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const [file, url = "http://localhost:8901/", mode = "adaptive"] = process.argv.slice(2);
if (!file) throw new Error("Pass a single planar STEP body with at least 4096 faces");
const browser = await chromium.launch({ channel: "chrome", args: chromeGpuArgs });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
  page.on("requestfailed", r => errors.push(r.url()));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.addInitScript(mode => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (value, ...args) {
      if (value?.format === "step") {
        if (mode === "whole") value.faceClusters = false;
        value.adaptive = mode === "adaptive";
        this.addEventListener("message", ({ data }) => {
          if (data.type === "error" && !data.retryWhole) window.failure = data.error;
          if (data.type === "clusterStats") {
            const end = data.lanes.map(l => l.finished);
            window.stats = { tailMs: Math.round(Math.max(...end)-Math.min(...end)),
              slowestMs: Math.round(Math.max(...data.lanes.map(l => l.longest))),
              decoderMiB: Math.round(data.lanes.reduce((a,l) => a+l.peak,0)/1048576) };
          }
        });
      }
      return send.call(this, value, ...args);
    };
  }, mode);
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    const start = performance.now();
    const frames = [], meshes = new Set(), handles = new Set();
    stage.on("render", () => {
      const model = stage.active;
      if (!model || !model.stats.triangles) return;
      handles.add(model);
      meshes.add(model.parts[0].mesh);
      const part = model.data.parts[0];
      if (part.prism && model.data.clusters?.[0]?.[0] !== part) window.failure = "Prism snapshot was copied";
      if (frames.at(-1)?.triangles !== model.stats.triangles) {
        frames.push({ ms: Math.round(performance.now() - start), parts: model.parts.length,
          triangles: model.stats.triangles, clusters: part.prism?.clusterCount, faces: part.faceRanges.length / 2 });
        if (model.loading && frames.length === 1) stage.parts.select(0);
      }
      if (!model.loading) window.result = { stats: window.stats, frames, meshes: meshes.size, handles: handles.size,
        selected: model.selectedPart, faces: part.faceIds?.length };
    });
  });
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.result || window.failure, null, { timeout: 90000 });
  const result = await page.evaluate(() => window.failure ?? window.result);
  console.log(mode, result);
  assert.equal(typeof result, "object");
  assert.deepEqual([result.handles, result.meshes], [1, 1]);
  assert(result.frames.every(frame => frame.parts === 1));
  if (mode !== "whole") {
    assert(result.frames.length >= 2);
    assert.equal(result.selected, 0);
    assert.equal(result.faces, result.frames.at(-1).faces);
  }
  if (file.endsWith("fluid_domain.step")) {
    assert.equal(result.frames.at(-1).faces, 123784);
    assert.equal(result.frames.at(-1).triangles, 546676);
  }
  if (process.argv.includes("--motion")) await checkMotion(page);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
