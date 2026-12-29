import { checkMotion } from "./check-motion.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const [url, ...files] = process.argv.slice(2).filter(x => x !== "--motion");
if (!files.length) throw new Error("Pass a viewer URL and GLB or STL files");
const browser = await chromium.launch({ channel: "chrome", args: chromeGpuArgs });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, serviceWorkers: "block" });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
  page.on("requestfailed", r => errors.push(r.url()));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  for (const file of files) {
    await page.locator("#fileInput").setInputFiles(file);
    await page.waitForFunction(() => {
      const model = window.__mzViewer.stage.active;
      return model && !model.loading;
    });
    const result = await page.evaluate(async () => {
      const { stage } = window.__mzViewer;
      const model = stage.active;
      if (!Object.getOwnPropertyDescriptor(model.data, "clusters")?.get ||
          stage.viewport.geometry.motion.size || stage.viewport.geometry.ranges.size) throw new Error("Expected direct draw on load");
      const { parts, clusters } = model.data;
      if (clusters !== model.data.clusters) throw new Error("Repeated range preparation");
      if (parts.length !== clusters.length) throw new Error("Missing source part");
      let views = 0;
      for (const [i, part] of parts.entries()) {
        let next = 0;
        for (const view of clusters[i]) {
          const run = view.sources[0];
          if (run.sourcePart !== i || run.firstTriangle !== next || run.triangleCount > 65536 ||
              view.position.buffer !== part.position.buffer || view.index?.buffer !== part.index?.buffer) {
            throw new Error("Invalid geometry view");
          }
          next += run.triangleCount;
          views++;
        }
        if (next * 3 !== (part.index?.length ?? part.position.length / 3)) throw new Error("Incomplete part");
      }
      const box = stage.renderer.domElement.getBoundingClientRect();
      let hit;
      for (const offset of [0, -0.1, 0.1, -0.2, 0.2]) {
        hit = await stage.selection.pick(box.left + box.width * (0.5 + offset), box.top + box.height / 2, { exact: true });
        if (hit) break;
      }
      if (hit?.triangleIndex == null || !clusters[hit.partIndex].some(({ sources: [run] }) =>
        hit.triangleIndex >= run.firstTriangle && hit.triangleIndex < run.firstTriangle + run.triangleCount)) {
        throw new Error("Pick did not resolve to a source triangle");
      }
      return { format: model.data.format, parts: parts.length, views, triangle: hit.triangleIndex };
    });
    if (process.argv.includes("--motion")) await checkMotion(page);
    await page.evaluate(() => {
      const { stage } = window.__mzViewer;
      const model = stage.active;
      let disposed = false;
      model.parts[0].mesh.geometry.addEventListener("dispose", () => { disposed = true; });
      stage.models.remove(model.id);
      if (!disposed || stage.modelList.length || stage.viewport.geometry.direct.size || stage.viewport.geometry.ranges.size || stage.viewport.geometry.motion.size) {
        throw new Error("Geometry not released");
      }
    });
    console.log(result);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
