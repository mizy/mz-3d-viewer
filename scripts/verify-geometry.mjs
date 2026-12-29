/** WebGPU coverage for indexed GLB occurrences, streamed clouds, Gaussian kernels and teardown. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const url = process.argv[2] ?? "http://localhost:8901/";
const errors = [];
const browser = await chromium.launch({ channel: "chrome", args: chromeGpuArgs });
const page = await browser.newPage({ viewport: { width: 960, height: 640 }, serviceWorkers: "block" });
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => {
  if (m.type() === "error" || /GPUValidationError|uncaptured|invalid shader/i.test(m.text())) errors.push(m.text().slice(0,300));
});
page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
page.on("requestfailed", r => { if (!r.failure()?.errorText.includes("ABORTED")) errors.push(r.url()); });

function indexedGlb() {
  const n = 256, vertices = (n + 1) ** 2;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const index = new Uint32Array(n * n * 6);
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
    const i = y * (n + 1) + x;
    positions.set([x/n,y/n,0], 3*i);
    normals[3*i + 2] = 1;
    if (x < n && y < n) index.set([i,i+1,i+n+1,i+1,i+n+2,i+n+1], (y*n + x)*6);
  }
  const data = Buffer.concat([positions,normals,index].map(array => Buffer.from(array.buffer)));
  const nodes = Array.from({ length: 24 }, (_, i) => ({ mesh:0, translation:[(i%6)*1.2, Math.floor(i/6)*1.2, 0] }));
  const document = {
    asset: { version:"2.0" }, scene:0, scenes:[{nodes:nodes.map((_,i)=>i)}], nodes,
    buffers:[{byteLength:data.length}],
    bufferViews:[{buffer:0,byteLength:positions.byteLength},
      {buffer:0,byteOffset:positions.byteLength,byteLength:normals.byteLength},
      {buffer:0,byteOffset:positions.byteLength*2,byteLength:index.byteLength}],
    accessors:[{bufferView:0,componentType:5126,type:"VEC3",count:vertices,min:[0,0,0],max:[1,1,0]},
      {bufferView:1,componentType:5126,type:"VEC3",count:vertices},
      {bufferView:2,componentType:5125,type:"SCALAR",count:index.length}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2}]}]
  };
  const raw = JSON.stringify(document);
  const json = Buffer.from(raw.padEnd(Math.ceil(raw.length/4)*4));
  const total = 28 + json.length + data.length;
  const words = (...values) => Buffer.from(Uint32Array.from(values).buffer);
  return Buffer.concat([words(0x46546c67,2,total,json.length,0x4e4f534a),json,words(data.length,0x004e4942),data]);
}

async function verifyGlb() {
  await page.locator("#fileInput").setInputFiles({name:"indexed.glb",mimeType:"model/gltf-binary",buffer:indexedGlb()});
  await page.waitForFunction(() => window.__mzViewer.stage.active?.stats.triangles === 3145728);
  const before = await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    await s.materials.setDisplayStyle("solid");
    s.view.fit(false);
    await s.captureNextFrame();
    const full = s.graphicsFrame;
    const model = s.active;
    const state = s.viewport.geometry.large.get(model);
    if (!state?.available) throw Error("missing indexed pages");
    const original = model.parts.map(p => p.mesh.geometry);
    if (state.pages.some(p => !p.geometry.index || p.geometry.index.array.buffer !== p.cluster.index.buffer)) throw Error("index copy");
    s.drawFrame(true,1,true,"geometry");
    if (model.parts.some((p,i) => original[i] !== p.mesh.geometry)) throw Error("mesh identity changed");
    return { parts:model.parts.length, pages:state.pages.length, jobs:state.pending, bytes:full.load.residentBytes,
      tracked:full.load.trackedPages, triangles:full.triangles };
  });
  console.log("GLB", before);
  assert.equal(before.parts,24);
  assert.equal(before.pages,48);
  assert.equal(before.jobs,2);
  assert.equal(before.tracked,before.pages);
  assert.equal(before.bytes, 257 ** 2 * 24 + 256 ** 2 * 24);
  assert(before.triangles >= 3145728);
  await page.waitForFunction(() => {
    const s = window.__mzViewer.stage;
    return !s.viewport.geometry.large.get(s.active).pending;
  });
  const after = await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    const state = s.viewport.geometry.large.get(s.active);
    const motion = s.drawFrame(true,0.625,true,"combined");
    const indices = new Set(state.pages.map(p => p.motion?.index));
    const stable = s.drawFrame(true,0.5,true,"tight");
    const active = s.active;
    const first = active.parts[0].mesh;
    const x = first.position.x;
    first.position.x = 600;
    const partial = s.drawFrame(false,1);
    first.position.x = x;
    const restored = s.drawFrame(false,1);
    s.models.clear();
    await s.captureNextFrame();
    return { failed:state.failed, indices:indices.size, method:motion.reconstruction, uploaded:stable.load.uploadedBytes,
      culled:restored.triangles-partial.triangles, left:s.graphicsFrame.load };
  });
  console.log("GLB motion",after);
  assert.equal(after.failed,0);
  assert.equal(after.indices,2);
  assert.equal(after.method,"fsr1");
  assert.equal(after.uploaded,0);
  assert.equal(after.culled,131072);
  assert.equal(after.left.trackedPages,0);
  assert.equal(after.left.residentBytes,0);
}

async function verifySources() {
  const result = await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    const bounds = [-1,-1,-1,1,1,1];
    const positions = Float32Array.from({length:30000}, (_,i) => [Math.sin(i*0.19),Math.sin(i*1.3),0][i%3]);
    const points = {kind:"points",bounds,positions};
    const kernels = Float32Array.of(0,0,0,0.13,1,0,0,0.25,1,0.12,0.2,7);
    const gaussian = {kind:"gaussian",bounds,kernels};
    const mesh = {kind:"mesh",cluster:{bounds, name:"tri", color:[0,0.9,0.2],
      sources:[{sourcePart:0,firstTriangle:0,triangleCount:1}],faceRanges:new Uint32Array(),
      position: Float32Array.of(-1,-1,0,0,-1,0,-1,0,0), normal:null,index:Uint16Array.of(0,1,2)}};
    const cloud = s.geometry.add(points);
    await cloud.ready;
    s.view.fit(false);
    const a = await s.captureNextFrame();
    const bytes = s.graphicsFrame.load.residentBytes;
    const layer = s.geometry.add(gaussian);
    await layer.ready;
    const b = await s.captureNextFrame();
    s.view.setReconstruction("taau");
    if (s.drawFrame(true,0.5,true,"pixels").reconstruction !== "fsr1") throw Error("Gaussian used temporal history");
    layer.setVisible(false);
    if (s.drawFrame(true,0.5,true,"pixels").reconstruction !== "taau") throw Error("Hidden Gaussian blocked TAAU");
    s.view.setReconstruction("auto");
    const c = await s.captureNextFrame();
    cloud.setVisible(false);
    layer.setVisible(true);
    const splat = await s.captureNextFrame();
    s.section.set([{axis:"z",ratio:0,reversed:false}]);
    const clipped = await s.captureNextFrame();
    s.section.clear();
    const restored = await s.captureNextFrame();
    layer.setVisible(false);
    cloud.setVisible(true);
    const valid = a.length > 10000 && a !== b && a === c && splat === restored && clipped !== splat;
    const far = s.geometry.add({ ...points, positions: Float32Array.of(500,500,500), bounds:[500,500,500,501,501,501] });
    await far.ready;
    await s.captureNextFrame();
    const later = s.graphicsFrame.load;
    far.dispose();
    layer.dispose();
    cloud.dispose();
    const frames = [];
    const stream = s.geometry.add(async function* () {
      for (const packet of [points,mesh,gaussian]) {
        yield packet;
        frames.push(s.graphicsFrame.load.trackedPages);
      }
    });
    stream.setVisible(false);
    await s.captureNextFrame();
    if (frames.length) throw Error("Hidden stream requested a new chunk");
    stream.setVisible(true);
    await stream.ready;
    const full = await s.captureNextFrame();
    const streamed = s.graphicsFrame.load;
    stream.dispose();
    let abort, late, closed = 0;
    const pending = s.geometry.add(signal => {
      abort = signal;
      return { [Symbol.asyncIterator]() { return this; }, next: () => new Promise(resolve => {late=resolve;}),
        return: async () => {closed++;return {done:true};} };
    });
    pending.dispose();
    const cancelled = await pending.ready.catch(e => e.name);
    late({done:false,value:points});
    const bad = s.geometry.add(async function* () { yield points; yield {...points, positions:new Float32Array(2)}; });
    const failed = await bad.ready.catch(e => e.name);
    const empty = await s.captureNextFrame();
    const drained = s.graphicsFrame;
    await new Promise(resolve => setTimeout(resolve,250));
    return {valid,bytes, uploaded:later.uploadedBytes, frames, streamed, cancelled, failed, aborted:abort.aborted, closed,
      drained:drained.load, idle:s.graphicsFrame === drained, painted:full !== empty && full !== b,
      original:positions.byteLength, hidden:later.visiblePages < later.trackedPages};
  });
  console.log("mixed stream", result);
  assert(result.valid && result.hidden && result.painted && result.idle && result.aborted);
  assert.equal(result.original,result.bytes);
  assert.equal(result.uploaded,0);
  assert.deepEqual(result.frames,[1,2,3]);
  assert.equal(result.streamed.trackedPages,3);
  assert.equal(result.cancelled,"AbortError");
  assert.equal(result.failed,"RangeError");
  assert.equal(result.closed,1);
  assert.equal(result.drained.residentBytes,0);
  assert.equal(result.drained.trackedPages,0);
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  await verifyGlb();
  await verifySources();
  assert.deepEqual(errors,[]);
} finally {
  if (errors.length) console.error(errors.slice(0,4));
  await browser.close();
}
