/** Loading, cancellation and resource lifetime regressions against a running dev or built site. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";

const url = process.argv.find((arg) => arg.startsWith("--url="))?.slice(6) ?? "http://localhost:8899/";
const fixtures = await mkdtemp(path.join(tmpdir(), "mz-loading-"));
const sample = (name) => new URL(`../samples/${name}`, import.meta.url).pathname;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ serviceWorkers: "block" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
await page.addInitScript(() => {
  window.frameWork = { callbacks: 0, submits: 0 };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => raf(time => { window.frameWork.callbacks++; callback(time); });
  const submit = GPUQueue.prototype.submit;
  GPUQueue.prototype.submit = function(...args) { window.frameWork.submits++; return submit.apply(this, args); };
  window.liveUrls = new Set();
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (blob) => { const url = create(blob); window.liveUrls.add(url); return url; };
  URL.revokeObjectURL = (url) => { window.liveUrls.delete(url); revoke(url); };
  window.workers = [];
  const OriginalWorker = Worker;
  window.Worker = class extends OriginalWorker {
    constructor(url, options) {
      super(url, options);
      const entry = { url: String(url), terminated: false, messages: 0 };
      window.workers.push(entry);
      const postMessage = this.postMessage.bind(this);
      this.postMessage = (...args) => { entry.messages++; postMessage(...args); };
      const terminate = this.terminate.bind(this);
      this.terminate = () => { entry.terminated = true; terminate(); };
    }
  };
});

async function open(files) {
  await page.locator("#fileInput").setInputFiles(files);
  await page.waitForFunction(() => document.getElementById("progressWrap").hidden && window.__mzViewer.stage.active !== null);
}

async function showOriginalMaterial() {
  await openTool(page, "#materialBtn", "click");
  await page.locator('[data-material="original"]').click();
  await page.keyboard.press("Escape");
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer !== undefined);
  await open([sample("obj/cube.obj"), sample("obj/cube.mtl"), sample("obj/cube-texture.png")]);
  await showOriginalMaterial();
  assert.equal(await page.evaluate(() => window.liveUrls.size), 0, "OBJ revokes its local texture URLs after loading");

  // Observe the actual disposal events, including resources shared within a model.
  await page.evaluate(() => {
    const model = window.__mzViewer.stage.active;
    const mesh = model.appearance.surfaces[0].mesh;
    model.root.add(mesh.clone());
    window.disposed = { geometry: 0, material: 0, texture: 0 };
    mesh.geometry.addEventListener("dispose", () => window.disposed.geometry++);
    mesh.material.addEventListener("dispose", () => window.disposed.material++);
    mesh.material.map.addEventListener("dispose", () => window.disposed.texture++);
  });
  await page.locator("#brandLink").click();
  assert.deepEqual(await page.evaluate(() => window.disposed), { geometry: 1, material: 1, texture: 1 }, "shared model resources released once");
  console.log("✓ OBJ companion URLs and shared texture/material/geometry disposal");

  // Turn the committed GLB into a glTF with real external BIN and PNG companions.
  const glb = await readFile(sample("gltf/Box.glb"));
  const jsonLength = glb.readUInt32LE(12);
  const model = JSON.parse(glb.subarray(20, 20 + jsonLength).toString());
  model.buffers[0].uri = "geometry.bin";
  model.images = [{ uri: "cube-texture.png" }];
  model.textures = [{ source: 0 }];
  model.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
  const instanceNode = model.nodes.length;
  model.nodes.push({ mesh: 0, translation: [2, 0, 0] });
  model.scenes[model.scene].nodes.push(instanceNode);
  const binary = glb.subarray(28 + jsonLength);
  const primitive = model.meshes[0].primitives[0];
  const vertexCount = model.accessors[primitive.attributes.POSITION].count;
  const uv = Buffer.alloc(vertexCount * 8);
  for (let i = 0; i < vertexCount; i++) {
    uv.writeFloatLE(i % 2, i * 8);
    uv.writeFloatLE(Math.floor(i / 2) % 2, i * 8 + 4);
  }
  primitive.attributes.TEXCOORD_0 = model.accessors.length;
  model.accessors.push({ bufferView: model.bufferViews.length, componentType: 5126, count: vertexCount, type: "VEC2" });
  model.bufferViews.push({ buffer: 0, byteOffset: binary.length, byteLength: uv.length, target: 34962 });
  model.buffers[0].byteLength = binary.length + uv.length;
  const gltfPath = path.join(fixtures, "external.gltf");
  const binPath = path.join(fixtures, "geometry.bin");
  await writeFile(gltfPath, JSON.stringify(model));
  await writeFile(binPath, Buffer.concat([binary, uv]));
  await open([gltfPath, binPath, sample("obj/cube-texture.png")]);
  await showOriginalMaterial();
  assert(await page.evaluate(() => window.__mzViewer.stage.active.edges === null &&
    !window.workers.some(worker => worker.url.includes("edges.worker"))), "glTF skips CAD edge extraction");
  assert(await page.evaluate(() => window.__mzViewer.stage.active.appearance.surfaces.some(({ mesh }) => mesh.material.map?.image)), "glTF external PNG loaded");
  assert.equal(await page.evaluate(() => window.liveUrls.size), 0, "glTF releases its companion URLs");
  await page.evaluate(() => {
    const image = window.__mzViewer.stage.active.appearance.surfaces[0].mesh.material.map.image;
    window.bitmapClosed = 0;
    const close = image.close.bind(image);
    image.close = () => { window.bitmapClosed++; close(); };
  });
  await page.locator("#brandLink").click();
  assert.equal(await page.evaluate(() => window.bitmapClosed), 1, "glTF ImageBitmap released");
  console.log("✓ glTF external BIN/PNG, shared geometry without synthetic edges, and resource disposal");

  // Keep the real CAD worker's engine download pending, then cancel without waiting for it.
  let releaseEngine;
  let engineRequested;
  const engineGate = new Promise((resolve) => { releaseEngine = resolve; });
  const engineRequest = new Promise((resolve) => { engineRequested = resolve; });
  await context.route("**/occt-import-js.wasm", async (route) => { engineRequested(); await engineGate; await route.continue(); });
  await page.locator("#fileInput").setInputFiles(sample("step/conical-surface.step"));
  await engineRequest;
  await page.locator("#cancelBtn").click();
  await page.waitForFunction(() => document.getElementById("progressWrap").hidden, null, { timeout: 2000 });
  assert(await page.evaluate(() => window.workers.filter((worker) => worker.url.endsWith("step-worker.js")).every((worker) => worker.terminated)), "CAD cancellation terminates its worker");
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.modelList.length), 0);
  releaseEngine();
  await context.unrouteAll({ behavior: "wait" });
  await open(sample("stl/cube-10x10.stl"));
  console.log("✓ CAD cancellation terminates the worker and permits the next import immediately");

  assert(await page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    await stage.setDisplayStyle("edges");
    return stage.active.edges === null && stage.active.edgeBuild === null;
  }), "STL does not create a crease worker even if edges were requested");
  await page.evaluate(() => window.__mzViewer.stage.setDisplayStyle("solid"));
  let binaryDownloads = 0;
  await context.route("**/occt-import-js.wasm", async route => {
    binaryDownloads++;
    await route.fulfill({ response: await route.fetch(), contentType: "application/octet-stream" });
  });
  await open(sample("step/conical-surface.step"));
  assert.equal(binaryDownloads, 1, "a generic MIME type only downloads the Wasm once");
  await context.unrouteAll({ behavior: "wait" });
  assert(await page.evaluate(async () => {
    const stage = window.__mzViewer.stage, cad = stage.active;
    const pending = stage.setDisplayStyle("edges");
    await Promise.resolve(); // The preceding STL has no CAD edges.
    const task = cad.edgeBuild;
    const second = stage.setDisplayStyle("edges");
    await stage.setDisplayStyle("solid");
    await Promise.all([pending, second]);
    return task?.abort.signal.aborted && cad.edges === null && cad.edgeBuild === null;
  }), "changing styles cancels a pending CAD boundary build");
  await page.evaluate(() => window.__mzViewer.stage.setDisplayStyle("edges"));
  assert(await page.evaluate(() => {
    const [stl, cad] = window.__mzViewer.stage.modelList;
    return stl.edges === null && cad.edges.children.length > 0 &&
      cad.edges.children.every((line, i) => line.matrixWorld === cad.parts[i].mesh.matrixWorld);
  }), "mixed scenes draw boundaries on the CAD model only");
  console.log("✓ CAD-only edges in mixed scenes and cancellation");
  await page.locator("#brandLink").click();
  await page.locator("#demoBtn").click();
  await openTool(page, "#entitiesBtn", "click");
  await page.evaluate(() => { window.firstEntity = [...document.querySelectorAll(".entity-name")].find(row => row.title === "轴心"); });
  await page.locator("#entitySearch").fill("轴心");
  await page.locator(".entity-name:visible").click();
  assert.equal(await page.locator(".entity-name:visible").count(), 1);
  assert(await page.evaluate(() => window.firstEntity === document.querySelector(".entity-name")), "search and selection preserve existing rows");
  await page.locator("#entitiesClose").click();
  await page.waitForTimeout(700);
  const calls = await page.evaluate(() => window.__mzViewer.stage.renderer.info.render.calls);
  await page.evaluate(() => {
    const controls = window.__mzViewer.stage.controls;
    const update = controls.update.bind(controls);
    window.idleControllerUpdates = 0;
    controls.update = () => { window.idleControllerUpdates++; update(); };
  });
  const idleWork = await page.evaluate(() => ({ ...window.frameWork }));
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => window.frameWork), idleWork, "no idle animation callbacks or WebGPU submissions");
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.renderer.info.render.calls), calls, "idle scene does not redraw");
  assert.equal(await page.evaluate(() => window.idleControllerUpdates), 0, "idle viewer does not run camera updates");
  await page.keyboard.press("g");
  await page.waitForFunction((calls) => window.__mzViewer.stage.renderer.info.render.calls > calls, calls);
  await page.keyboard.press("g");
  const captures = await page.evaluate(() => Promise.all([window.__mzViewer.capture(), window.__mzViewer.capture()]));
  assert(captures.every((data) => data.startsWith("data:image/png")) && captures[0] === captures[1]);
  // Scroll the render surface out of view in the same document. Changing a visible property
  // must stay pending until an explicit capture or until the observer sees the canvas again.
  await page.evaluate(() => { document.getElementById("view").style.transform = "translateY(150vh)"; });
  await page.waitForTimeout(250);
  const offscreen = await page.evaluate(() => ({ ...window.frameWork }));
  await page.evaluate(() => window.__mzViewer.stage.setGridVisible(true));
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => window.frameWork), offscreen, "offscreen invalidation sleeps");
  const captured = await page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    let frames = 0;
    const prior = stage.onRender;
    stage.onRender = () => { frames++; prior?.(); };
    try {
      const [a, b] = await Promise.all([stage.captureNextFrame(), stage.captureNextFrame()]);
      return frames === 1 && a === b && a.startsWith("data:image/png");
    } finally { stage.onRender = prior; }
  });
  assert(captured, "explicit offscreen captures share one frame");
  const afterCapture = await page.evaluate(() => ({ ...window.frameWork }));
  await page.evaluate(() => window.__mzViewer.stage.setGridVisible(false));
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => window.frameWork), afterCapture);
  await page.evaluate(() => { document.getElementById("view").style.transform = ""; });
  await page.waitForFunction(submits => window.frameWork.submits > submits, afterCapture.submits);
  console.log("✓ idle CPU callbacks and GPU submissions stop; offscreen changes, explicit capture and return to view");
  await page.screenshot({ path: path.join(tmpdir(), "mz-3d-viewer-fixed.png") });
  console.log("✓ stable entity rows, idle rendering, redraw after changes and concurrent screenshots");
  assert.deepEqual(errors, [], "no browser errors");
} finally {
  await browser.close();
  await rm(fixtures, { recursive: true, force: true });
}
