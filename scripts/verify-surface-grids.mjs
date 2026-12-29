import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";
const browser = await chromium.launch({ channel: "chrome", args: chromeGpuArgs });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (!r.ok() && r.status() >= 400) errors.push(r.url()); });
  await page.goto(process.argv[2] ?? "http://localhost:18972/");
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  const report = await page.evaluate(async () => {
    const { sampleSurfaceGrids: sample } = await import("/src/lib/index.ts");
    const device = window.__mzViewer.stage.renderer.backend.device;
    const axis = { degree: 1, knots: [0,0,1,1] };
    const surfaces = Array.from({ length: 96 }, (_, i) => ({
      kind: "bezier", steps: 96 + i % 3,
      controls: Float64Array.from({ length: 48 }, (_, j) => 10 * Math.sin(i + j))
    }));
    surfaces.splice(3, 0, { kind: "nurbs", steps: 63, definition: { axes: [axis, axis],
      poles: [[1,0,0],[1,1,2],[2,0,3],[2,1,5]], weights: [1,2,3,1] } });
    const abort = new AbortController();
    const pending = sample(surfaces, { device, signal: abort.signal });
    abort.abort();
    if (await pending.then(() => false, e => e.name !== "AbortError")) throw Error("Cancellation failed");
    if (await sample([{ ...surfaces[0], steps: 0 }]).then(() => true, () => false)) throw Error("Invalid steps accepted");
    const times = [];
    for (const gpu of [false,true,false,true]) {
      const start = performance.now();
      const result = await sample(surfaces, gpu ? { device } : {});
      times.push({ gpu, ms: Math.round(performance.now()-start), result });
    }
    const [{ result: cpu }, { result: gpu }] = times.slice(2);
    let error = 0;
    for (let i=0; i<cpu.positions.length; i++) error = Math.max(error, Math.abs(cpu.positions[i]-gpu.positions[i]));
    return { times: times.map(({ms}) => ms), error, vertices: cpu.positions.length/3,
      f32: gpu.positions instanceof Float32Array, same: ["indices","offsets"].every(k =>
        gpu[k].length === cpu[k].length && gpu[k].every((v,i) => v === cpu[k][i])) };
  });
  console.log(report, errors);
  assert(report.same && report.f32 && report.error < 1e-5);
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
