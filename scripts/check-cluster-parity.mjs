import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";
const [file, url = "http://localhost:18971/"] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", args: chromeGpuArgs });
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    const send = Worker.prototype.postMessage;
    window.attempts = [];
    Worker.prototype.postMessage = function (value, ...args) {
      if (value?.format === "step") {
        window.attempts.push(value.faceClusters);
        if (window.mode === "repair" && value.faceClusters) {
          this.addEventListener("message", event => {
            if (event.data.type !== "chunk" || !event.data.replace) return;
            event.stopImmediatePropagation();
            this.dispatchEvent(new MessageEvent("message", { data: { type: "error", retryWhole: true, error: "repair" } }));
          });
        }
      }
      return send.call(this, value, ...args);
    };
    stage.on("render", () => {
      if (window.mode === "abort" && stage.active?.loading && stage.active.data.parts[0]?.prism) {
        window.cancelled = true;
        document.querySelector("#cancelBtn").click();
      }
    });
  });
  for (const mode of ["abort", "adaptive", "repair"]) {
    await page.evaluate(mode => { window.mode = mode; }, mode);
    const input = page.locator("#fileInput");
    await input.setInputFiles(file);
    await page.waitForFunction(mode => {
      const stage = window.__mzViewer.stage;
      if (!document.querySelector("#progressWrap").hidden) return false;
      if (mode === "abort") return window.cancelled && stage.modelList.length === 0;
      return stage.modelList.length === (mode === "repair" ? 2 : 1) && !stage.active.loading;
    }, mode, { timeout: 35000 });
  }
  const result = await page.evaluate(() => {
    const [stream, whole] = window.__mzViewer.stage.modelList.map(m => m.data.parts[0]);
    const byId = new Map(Array.from(whole.faceIds, (id,i) => [id,i]));
    if (!stream.prism || whole.prism || stream.faceIds.length !== byId.size ||
        JSON.stringify(stream.assemblyPath) !== JSON.stringify(whole.assemblyPath)) throw Error("Occurrence mismatch");
    for (let i = 0; i < stream.faceIds.length; i++) {
      const other = byId.get(stream.faceIds[i]);
      const a = stream.faceRanges[2*i], b = whole.faceRanges[2*other];
      const count = stream.faceRanges[2*i+1] - a + 1;
      if (count !== whole.faceRanges[2*other+1] - b + 1) throw Error("Face interval mismatch");
      for (let k = 0; k < count*3; k++) {
        const x = stream.index[a*3+k]*3, y = whole.index[b*3+k]*3;
        for (let d = 0; d < 3; d++) {
          if (stream.position[x+d] !== whole.position[y+d] || stream.normal[x+d] !== whole.normal[y+d] ||
              stream.colors[x+d] !== (whole.colors?.[y+d] ?? whole.color[d])) throw Error("Vertex mismatch at " + i);
        }
      }
    }
    return { attempts: window.attempts, matched: byId.size };
  });
  console.log(result);
  assert.deepEqual(result.attempts, [true,true,true,false]);
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
