import assert from "node:assert/strict";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const [url, manifest, directory] = process.argv.slice(2);
if (!directory) throw Error("Expected viewer URL, UVF Original 93M manifest.json and binary directory");
const files = JSON.parse(readFileSync(manifest, "utf8")).filter(m => m.type === "SolidGeometry")
  .map(m => m.resources.buffers.path);
assert.equal(new Set(files).size, 152);
assert(files.every(name => /^body\d{5}\.bin$/.test(name)));
assert.equal(files.reduce((n,name) => n + statSync(join(directory,name)).size, 0), 1116737352);
const server = createServer((req,res) => {
  const file = req.url.slice(1);
  if (!files.includes(file)) return res.writeHead(404).end();
  res.setHeader("Access-Control-Allow-Origin",new URL(url).origin);
  createReadStream(join(directory,file)).pipe(res);
});
const browser = await chromium.launch({ channel: "chrome", args: chromeGpuArgs });
try {
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const page = await browser.newPage({ viewport: { width:1200, height:800 }, serviceWorkers:"block" });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  // Obtain the production build's Three constructors without shipping a second copy of Three.
  const triangle = "solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid x\n";
  await page.locator("#fileInput").setInputFiles({ name:"seed.stl", mimeType:"application/octet-stream", buffer:Buffer.from(triangle) });
  await page.waitForFunction(() => window.__mzViewer.stage.active && !window.__mzViewer.stage.active.loading);
  const initial = await page.evaluate(async ({ files, port }) => {
    const { stage } = window.__mzViewer;
    const seed = stage.active.parts[0].mesh;
    const root = seed.parent.clone(false), material = seed.material.clone();
    stage.removeModel(stage.active.id);
    const load = async name => {
      const response = await fetch("http://127.0.0.1:" + port + "/" + name);
      if (!response.ok) throw Error(name);
      const data = new Float32Array(await response.arrayBuffer());
      const geometry = new seed.geometry.constructor();
      geometry.setAttribute("position", new seed.geometry.attributes.position.constructor(data, 3));
      const mesh = new seed.constructor(geometry, material);
      mesh.name = name;
      return mesh;
    };
    for (let i=0; i<files.length; i+=4) root.add(...await Promise.all(files.slice(i,i+4).map(load)));
    stage.addModel({ format:"stl", sourceUnit:"unknown", warnings:[], root }, "Original 93M");
    stage.setProjection("orthographic");
    await stage.setDisplayStyle("solid");
    stage.view.fit();
    const source = stage.active.parts.map(p => p.mesh.geometry);
    const first = stage.drawFrame(false,1,true);
    if (!first.load.deferred || first.load.uploadedBytes > first.budget.uploadBytes) throw Error("First upload budget");
    const deferred = stage.viewport.geometry.residency.deferred;
    const exact = stage.drawFrame(false,1);
    if (exact.load.deferred || exact.budget.route !== "full" || exact.budget.uploadBytes !== Infinity) {
      throw Error("Full capture must admit the entire model");
    }
    const render = stage.renderer.render;
    const failure = Error("Simulated display failure");
    let bound = false;
    stage.renderer.render = () => {
      bound = source.some((g,i) => stage.active.parts[i].mesh.geometry !== g);
      throw failure;
    };
    try { stage.drawFrame(false, 1); }
    catch (error) { if (error !== failure) throw error; }
    finally { stage.renderer.render = render; }
    if (!bound || source.some((g,i) => stage.active.parts[i].mesh.geometry !== g)) throw Error("Page rollback failed");
    stage.drawFrame(true,1);
    if (source.some((g,i) => stage.active.parts[i].mesh.geometry !== g)) throw Error("Source geometry replaced");
    return { parts: source.length, first:first.triangles, exact:exact.triangles, deferred };
  }, { files, port:server.address().port });
  assert.equal(initial.parts,152);
  assert(initial.deferred && initial.first < initial.exact && initial.exact >= 31020482);
  await page.waitForFunction(() => {
    const { stage } = window.__mzViewer;
    return stage.viewport.geometry.large.get(stage.active)?.pending === 0;
  }, null, { timeout:120000 });
  const motion = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const state = stage.viewport.geometry.large.get(stage.active);
    const camera = stage.camera;
    const center = stage.active.box.getCenter(camera.position.clone());
    const diameter = stage.active.box.min.distanceTo(stage.active.box.max);
    camera.left = -0.75 * diameter;
    camera.right = -camera.left;
    camera.top = 0.5 * diameter;
    camera.bottom = -camera.top;
    camera.up.set(0,0,1);
    camera.position.set(2*Math.cos(0.6),2*Math.sin(0.6),1.05).multiplyScalar(diameter).add(center);
    camera.lookAt(center);
    const indices = state.pages.map(p => p.motion?.index);
    async function sample(zoom) {
      stage.camera.zoom = zoom;
      stage.camera.updateProjectionMatrix();
      const info = stage.drawFrame(true, 1, false, "geometry");
      if (info.width !== 1200 || info.budget.route !== "geometry" || info.load.preparing) throw Error("Geometry-only budget");
      const draws = new Uint32Array(await stage.renderer.getArrayBufferAsync(state.culling.commands));
      let triangles = 0, exact = 0;
      for (let i=0; i<draws.length; i+=5) {
        const p = state.pages[i/5];
        if (draws[i] + draws[i+2] > p.motion?.index.count) throw Error("Invalid indirect range");
        triangles += draws[i]/3;
        if (draws[i] && draws[i+2] >= p.coarse + p.medium) exact++;
      }
      return { triangles, exact };
    }
    const whole = await sample(1), zoomed = await sample(6);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    const pixels = stage.drawFrame(true, 0.75, true, "pixels");
    if (pixels.width !== 900 || pixels.outputWidth !== 1200 || pixels.reconstruction !== "fsr1" || pixels.triangles < 31020482 || pixels.load.uploadedBytes) {
      throw Error("Pixel-only rendering must reuse exact geometry");
    }
    const combined = stage.drawFrame(true, 0.625, true, "combined");
    const tight = stage.drawFrame(true, 0.5, true, "tight");
    for (const [info, width] of [[combined, 750], [tight, 600]]) {
      if (info.width !== width || info.outputWidth !== 1200 || info.reconstruction !== "fsr1" ||
          info.load.uploadedBytes || info.load.trackedPages !== state.pages.length) throw Error("Combined route lost page reuse");
    }
    const restored = stage.drawFrame(false, 1);
    if (restored.width !== 1200 || restored.triangles < 31020482 || restored.load.deferred) throw Error("Capture regression");
    if (state !== stage.viewport.geometry.large.get(stage.active) || indices.some((index, i) => index !== state.pages[i].motion?.index)) {
      throw Error("Switching budgets replaced prepared geometry");
    }
    const bytes = stage.viewport.geometry.residency.bytes;
    stage.removeModel(stage.active.id);
    if (stage.viewport.geometry.large.size || stage.viewport.geometry.residency.trackedPages || stage.viewport.geometry.residency.bytes) throw Error("Page leak");
    return { whole,zoomed,bytes,failed:state.failed, pages:combined.load.trackedPages, widths:[combined.width,tight.width,restored.width] };
  });
  console.log({initial,motion});
  assert.equal(motion.failed,0);
  assert(motion.whole.triangles > 0 && motion.whole.triangles < 31020482 / 2);
  assert(motion.zoomed.exact > motion.whole.exact);
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  server.close();
}
