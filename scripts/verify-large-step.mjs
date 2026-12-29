/** WebGPU regression and file-open benchmark. Pass --model=/path/to/assembly.step for a real model. */
import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const arg = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const url = arg("url") ?? "http://localhost:8899/";
const offline = process.argv.includes("--offline");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
let fixtureDir;

async function openPage(context) {
  context ??= await browser.newContext({ viewport: { width: 1440, height: 900 },
    serviceWorkers: offline ? "allow" : "block", reducedMotion: "reduce" });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.addInitScript(({ profiling }) => {
    window.cadMessages = [];
    window.Worker = class extends Worker {
      postMessage(message, ...args) {
        if (profiling && message.format === "step" && message.params) message.profile = true;
        super.postMessage(message, ...args);
      }
      constructor(url, options) {
        super(url, options);
        if (String(url).includes("step-worker.js")) this.addEventListener("message", ({ data }) => {
          if (data.type === "timings" || data.type === "load-profile") window.cadMessages.push(data);
          if (["progress", "chunk", "done", "fingerprint"].includes(data.type)) {
            window.cadMessages.push({ type: data.type, stage: data.stage, label: data.label, time: performance.now() });
          }
        });
      }
    };
  }, { profiling: process.argv.includes("--profile") });
  if (process.argv.includes("--legacy-picks")) await page.addInitScript(() => {
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = function(options) {
      if (options?.requiredFeatures?.includes("primitive-index")) return Promise.reject(Error("optional feature unavailable"));
      return request.call(this, options);
    };
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  if (offline) {
    await page.waitForFunction(() => navigator.serviceWorker.controller && window.__mzViewer.cadEngine().status === "ready");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.clearBrowserCache");
    await page.context().setOffline(true);
    await page.reload();
    await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu" && window.__mzViewer.stage.modelList.length === 0);
  }
  return page;
}

async function fixture() {
  const cube = await readFile(new URL("../samples/step/cube-10x10.stp", import.meta.url), "utf8");
  const [header, rest] = cube.split("DATA;");
  const entities = rest.slice(0, rest.indexOf("ENDSEC;"));
  const solids = Array.from({ length: 96 }, (_, part) => {
    const dx = part % 12 * 15;
    const dy = Math.floor(part / 12) * 15;
    return entities.replace(/#(\d+)/g, (_, id) => `#${Number(id) + part * 1000}`)
      .replace(/(CARTESIAN_POINT\('[^']*',\()([^)]*)/g, (_, prefix, values) => {
        const [x, y, z] = values.split(",").map(Number);
        return `${prefix}${x + dx}.,${y + dy}.,${z}.`;
      })
      .replace("COLOUR_RGB('',0.,0.,0.)", part % 2 ? "COLOUR_RGB('',0.8,0.1,0.2)" : "COLOUR_RGB('',0.,0.,0.)")
      .replaceAll("Cube 10x10", `Cube ${part + 1}`);
  });
  // Use a disk-backed file to exercise the large-import path without a large repo fixture.
  fixtureDir = await mkdtemp(join(tmpdir(), "mz-stream-step-"));
  const path = join(fixtureDir, "96-part-benchmark.stp");
  await writeFile(path, `${header}DATA;${solids.join("")}ENDSEC;\nEND-ISO-10303-21;\n`);
  await writeFile(join(fixtureDir, "compact.stp"), await readFile(path));
  const padding = Buffer.alloc(1024 * 1024, 32);
  for (let i = 0; i < 64; i++) await appendFile(path, padding);
  return path;
}

async function load(page, file, waitForEdges = false, inspectStream = false) {
  await page.evaluate(() => {
    window.cadMessages.length = 0;
    const { stage } = window.__mzViewer;
    const original = stage.onRender;
    const oldId = stage.active?.id;
    const frames = window.importFrames = { start: performance.now(), first: null, full: null };
    stage.onRender = () => {
      original?.();
      const model = stage.active;
      if (!model || model.id === oldId || stage.graphicsFrame.triangles <= 1) return;
      const frame = { ms: Math.round(performance.now() - frames.start), parts: model.parts.length,
        triangles: model.stats.triangles, draws: stage.graphicsFrame.drawCalls };
      frames.first ??= frame;
      if (!model.loading) {
        frames.full = frame;
        stage.onRender = original;
      }
    };
  });
  await page.locator("#fileInput").setInputFiles(file);
  if (inspectStream) await pickWhileLoading(page);
  await page.waitForFunction(() => window.importFrames.full || document.querySelector("#toast.error:not([hidden])"),
    null, { timeout: typeof file === "string" ? 900_000 : 30_000 });
  const failed = await page.locator("#toast.error:not([hidden])").allTextContents();
  if (failed.length) throw new Error(failed[0]);
  if (inspectStream) {
    assert(await page.evaluate(() => {
      const { stage } = window.__mzViewer;
      const { model, mesh, face } = window.streamPick;
      const same = stage.active === model && model.parts[model.selectedPart]?.mesh === mesh &&
        model.selectedFace?.start === face.start && model.selectedFace.count === face.count;
      stage.selectPart(null);
      return same;
    }), "the selected CAD face and its part survive the remaining chunks");
  }
  if (waitForEdges) await page.waitForFunction(() => window.__mzViewer.stage.active.edges !== null, null, { timeout: 120_000 });
  const { first, full, messages, elapsed } = await page.evaluate(() => ({
    ...window.importFrames, messages: window.cadMessages, elapsed: Math.round(performance.now() - window.importFrames.start)
  }));
  const begin = messages.find(({ stage }) => stage === "transfer")?.time;
  const mesh = messages.find(({ stage, label }) => stage === "tessellate" || label === "Prism · 离散曲面")?.time;
  const done = messages.find(({ type }) => type === "done")?.time;
  const phases = messages.find(message => message.type === "load-profile");
  return { workerPhases: phases?.worker, nativePhases: phases?.native, openMs: first.ms, initialParts: first.parts, initialTriangles: first.triangles, completeMs: full.ms,
    edgeReadyMs: waitForEdges ? elapsed : undefined,
    convertMs: begin !== undefined && mesh !== undefined ? Math.round(mesh - begin) : undefined,
    meshMs: done !== undefined && mesh !== undefined ? Math.round(done - mesh) : undefined,
    parsed: mesh !== undefined, disk: messages.some(({ label }) => label === "从磁盘缓存恢复网格" || label === "从本机缓存恢复网格"), chunks: messages.filter(({ type }) => type === "chunk").length,
    parts: full.parts, triangles: full.triangles, draws: full.draws };
}

async function pickWhileLoading(page) {
  await page.waitForFunction(() => window.importFrames.first || document.querySelector("#toast.error:not([hidden])"),
    null, { timeout: 900_000 });
  const picked = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const model = stage.active;
    if (!model?.loading) throw new Error("expected an incomplete model on its first frame");
    const image = new Image();
    image.src = await stage.captureNextFrame();
    await image.decode();
    const thumbnail = new OffscreenCanvas(128, 80);
    const context = thumbnail.getContext("2d");
    context.drawImage(image, 0, 0, thumbnail.width, thumbnail.height);
    const pixels = context.getImageData(0, 0, thumbnail.width, thumbnail.height).data;
    let visible = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - pixels[0]) + Math.abs(pixels[i + 1] - pixels[1]) +
          Math.abs(pixels[i + 2] - pixels[2]) > 30) visible++;
    }
    if (!model.loading || visible < 10) throw new Error("no visible geometry in the partial PNG");
    const canvas = document.getElementById("view").getBoundingClientRect();
    while (model.loading) {
      for (const { mesh } of model.parts.slice(0, 40)) {
        const geometry = mesh.geometry;
        const p = geometry.getAttribute("position");
        const world = stage.camera.position.clone().set(0, 0, 0);
        for (let i = 0; i < 3; i++) {
          const vertex = geometry.index?.getX(i) ?? i;
          world.x += p.getX(vertex) / 3;
          world.y += p.getY(vertex) / 3;
          world.z += p.getZ(vertex) / 3;
        }
        const ndc = mesh.localToWorld(world).project(stage.camera);
        if (Math.abs(ndc.x) >= 1 || Math.abs(ndc.y) >= 1) continue;
        const hit = await stage.pick(canvas.left + (ndc.x + 1) * canvas.width / 2,
          canvas.top + (1 - ndc.y) * canvas.height / 2, { inspect: true });
        if (hit?.face && model.loading) {
          stage.selectHit(hit);
          window.streamPick = { model, mesh: hit.mesh, face: hit.face };
          return true;
        }
      }
      await new Promise(requestAnimationFrame);
    }
    return false;
  });
  assert(picked, "exact face pick succeeds on an incomplete rendered assembly");
}

async function cancelDuringStream(page, file) {
  await page.locator("#demoBtn").click();
  const prior = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    await stage.captureNextFrame();
    const { trackedPages, residentBytes } = stage.graphicsFrame.load;
    return { id: stage.active.id, trackedPages, residentBytes };
  });
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.loading, null, { timeout: 900_000 });
  await page.evaluate(() => {
    const viewer = window.__mzViewer;
    viewer.setProjection(viewer.stage.projectionKind === "perspective" ? "orthographic" : "perspective");
  });
  await page.locator("#cancelBtn").click();
  await page.waitForFunction((id) => {
    const { stage } = window.__mzViewer;
    return stage.modelList.length === 1 && stage.active?.id === id && document.querySelector("#progressWrap").hidden &&
      document.querySelector("#projectionOrthographic").checked === (stage.projectionKind === "orthographic");
  }, prior.id);
  const restored = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    await stage.captureNextFrame();
    const { trackedPages, residentBytes } = stage.graphicsFrame.load;
    return { id: stage.active.id, trackedPages, residentBytes };
  });
  assert.deepEqual(restored, prior, "cancelled CAD pages must leave the viewport index and budget");
  await page.locator("#brandLink").click();
  console.log("✓ cancelling a visible partial import restores the previous scene");
}

async function verifyGpuCulling(page) {
  const counts = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const batch = stage.viewport.geometry.batches.get(stage.active);
    await stage.setDisplayStyle("solid");
    stage.setStandardView("front", false);
    const view = stage.captureCameraView();
    const counts = [];
    // Three's counters omit indirect draws. Observe only batches surviving its CPU frustum test.
    const submitted = new Map();
    const callbacks = new Map(batch.group.children.map(mesh => [mesh, mesh.onBeforeRender]));
    for (const mesh of callbacks.keys()) mesh.onBeforeRender = function () {
      const { indirect, indirectOffset, drawRange } = this.geometry;
      if (indirect) submitted.set(indirectOffset / 4, drawRange.count);
    };
    try {
      for (const zoom of [1, 6, 1]) {
        stage.restoreCameraView({ ...view, zoom: view.zoom * zoom });
        batch.gpuCulling = false;
        const reference = await stage.captureNextFrame();
        submitted.clear();
        batch.gpuCulling = true;
        if (reference !== await stage.captureNextFrame()) throw Error("GPU culling changed visible pixels");
        const commands = new Uint32Array(await stage.renderer.getArrayBufferAsync(batch.frustum.commands));
        let direct = 0, indirect = 0;
        for (const [word, count] of submitted) {
          direct += count / 3;
          indirect += commands[word] / 3;
        }
        counts.push({ zoom, direct, indirect });
      }
    } finally {
      for (const [mesh, callback] of callbacks) mesh.onBeforeRender = callback;
      batch.gpuCulling = false;
      stage.restoreCameraView(view);
      await stage.setDisplayStyle("edges");
    }
    return counts;
  });
  assert.deepEqual(counts[0], counts[2]);
  assert(counts[0].direct > 0 && counts[0].direct === counts[0].indirect, JSON.stringify(counts));
  assert(counts[1].indirect > 0 && counts[1].indirect < counts[1].direct, JSON.stringify(counts));
  console.log("✓ indirect CAD triangles at 1×, 6×, 1× with identical pixels", counts);
}

async function verifyBatches(page) {
  return page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const model = stage.active;
    const geometry = stage.viewport?.geometry ?? stage.viewport;
    const batches = geometry?.batches ?? stage.cadSurfaces;
    const batch = batches.get(model);
    if (!batch) throw new Error("STEP assembly never prepared render batches");
    if (geometry.edgeBatches) {
      const edgeBatch = geometry.edgeBatches.get(model);
      if (!edgeBatch || model.appearance.preset !== "original" ||
          new Set(model.parts.map(({ mesh }) => mesh.material.color.getHex())).size < 2) {
        throw new Error("expected source colors and packed CAD boundaries");
      }
      const edges = await stage.captureNextFrame();
      const edgeDraws = stage.graphicsFrame.drawCalls;
      geometry.edgeBatches.delete(model);
      try {
        if (edges !== await stage.captureNextFrame() || edgeDraws >= stage.graphicsFrame.drawCalls) {
          throw new Error("CAD line batch must match individual edge pixels with fewer draws");
        }
      } finally { geometry.edgeBatches.set(model, edgeBatch); }
      stage.setPartVisible(0, false);
      const hiddenEdges = await stage.captureNextFrame();
      geometry.edgeBatches.delete(model);
      try {
        if (hiddenEdges !== await stage.captureNextFrame()) throw Error("hidden part left stale CAD edges");
      } finally {
        geometry.edgeBatches.set(model, edgeBatch);
        stage.showAllParts();
      }
    }
    await stage.setDisplayStyle("solid");
    stage.setStandardView("front", false);
    const image = await stage.captureNextFrame();
    const batched = stage.graphicsFrame;
    if (batched.load?.trackedPages < 1 || !batched.load?.residentBytes) {
      throw Error("Prism batches must participate in viewport culling and residency");
    }
    await stage.captureNextFrame();
    if (stage.graphicsFrame.load.uploadedBytes !== 0) throw Error("Unchanged CAD batch was uploaded again");
    batches.delete(model);
    const reference = await stage.captureNextFrame();
    const original = stage.graphicsFrame;
    batches.set(model, batch);

    stage.setSections([{ axis: "x", ratio: 0.53, reversed: false }]);
    const clipped = await stage.captureNextFrame();
    batches.delete(model);
    const clippedReference = await stage.captureNextFrame();
    batches.set(model, batch);
    stage.setSections([]);

    const center = model.parts[0].mesh.geometry.boundingBox.getCenter(stage.camera.position.clone());
    const ndc = model.parts[0].mesh.localToWorld(center).project(stage.camera);
    const canvas = document.getElementById("view").getBoundingClientRect();
    const x = canvas.x + (ndc.x + 1) * canvas.width / 2;
    const y = canvas.y + (1 - ndc.y) * canvas.height / 2;
    const hit = await stage.pick(x, y, { inspect: true });
    stage.selectHit(hit);
    await stage.captureNextFrame();
    const selected = stage.graphicsFrame.drawCalls;
    const matchesOriginal = async () => {
      const mixed = await stage.captureNextFrame();
      batches.delete(model);
      try { return mixed === await stage.captureNextFrame(); }
      finally { batches.set(model, batch); }
    };
    if (!await matchesOriginal()) throw new Error("selected face changed in the batched image");
    stage.setHoveredSurface(hit);
    stage.selectPart(null);
    if (!await matchesOriginal()) throw new Error("hovered face changed in the batched image");
    stage.setHoveredSurface(null);
    stage.setPartVisible(4, false);
    stage.setPartVisible(16, false);
    stage.setPartVisible(32, false);
    stage.setPartVisible(65, false);
    if (!await matchesOriginal()) throw new Error("hidden members changed the batched image");
    stage.setSections([{ axis: "x", ratio: 0.53, reversed: false }]);
    if (!await matchesOriginal()) throw new Error("clipped mixed batch image changed");
    stage.setSections([]);
    stage.isolatePart(0);
    if (!await matchesOriginal()) throw new Error("isolated member image changed");
    stage.showAllParts();
    stage.setPartVisible(0, false);
    const hidden = await stage.pick(x, y, { inspect: true });
    stage.showAllParts();
    stage.selectPart(null);
    return { native: stage.picker.scene.nativeTriangles, batched, original, samePixels: image === reference && clipped === clippedReference && clipped !== image, face: hit?.face?.count,
      part: hit?.partIndex, expanded: (stage.picker?.scene ?? stage.pickScene).triangleGeometry.size,
      details: (stage.picker?.scene ?? stage.pickScene).detailGeometry.size, selected, hidden: hidden === null,
      visible: model.parts.every(({ mesh }) => mesh.visible) };
  });
}

async function checkEdgeVisibility(page) {
  const result = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const model = stage.active;
    const batches = stage.viewport.geometry.edgeBatches;
    const batch = batches.get(model);
    if (!batch) throw Error("the model has no packed CAD boundaries");
    const matrices = new Set(batch.members.map(line => line.matrixWorld));
    const members = model.parts.flatMap(({ mesh }, index) => matrices.has(mesh.matrixWorld) ? [index] : []);
    stage.setGraphicsMode("quality");
    stage.setStandardView("iso", false);
    await stage.setDisplayStyle("edges");
    stage.showAllParts();
    stage.selectPart(null);
    async function compare() {
      const image = await stage.captureNextFrame();
      const packed = stage.graphicsFrame.drawCalls;
      const geometry = batch.line.geometry;
      const attribute = geometry.getAttribute("instanceStart").data;
      const version = attribute.version;
      await stage.captureNextFrame();
      if (batch.line.geometry !== geometry || attribute.version !== version) throw Error("unchanged visibility uploads line positions again");
      const visible = batch.members.filter(line => line.visible);
      let count = 0;
      let exact = true;
      if (visible.length >= 2) {
        for (const line of visible) {
          const source = line.geometry.getAttribute("instanceStart").data.array;
          for (const coordinate of source) if (attribute.array[count++] !== coordinate) exact = false;
        }
        exact &&= count === geometry.instanceCount * 6;
      }
      batches.delete(model);
      try {
        const reference = await stage.captureNextFrame();
        return { packed, individual: stage.graphicsFrame.drawCalls, exact, image, reference };
      } finally { batches.set(model, batch); }
    }
    const full = await stage.captureNextFrame();
    const all = await compare();
    stage.restoreInspectionSelection(members.slice(0, 3));
    stage.isolateSelectedParts();
    stage.selectPart(null);
    const compact = await compare();
    stage.showAllParts();
    stage.setPartVisible(members[0], false);
    const hidden = await compare();
    stage.showAllParts();
    stage.restoreInspectionSelection(members.filter((_, index) => index % 3 === 1));
    stage.hideSelectedParts();
    stage.selectPart(null);
    const scattered = await compare();
    stage.isolatePart(members[0]);
    stage.selectPart(null);
    const isolated = await compare();
    stage.showAllParts();
    return { all, compact, hidden, scattered, isolated, restored: full === await stage.captureNextFrame() };
  });
  const draws = Object.fromEntries(["all", "compact", "hidden", "scattered", "isolated"].map(name =>
    [name, { packed: result[name].packed, individual: result[name].individual, sameSegments: result[name].exact }]));
  console.log("CAD boundary draws", draws);
  for (const name of ["all", "compact", "hidden", "scattered", "isolated"]) {
    await compareViewportPngs(page, result[name].reference, result[name].image, `CAD boundaries ${name}`);
  }
  for (const name of ["all", "compact", "hidden", "scattered"]) {
    assert(result[name].packed < result[name].individual, `${name} CAD boundaries stay batched`);
    assert(result[name].exact, `${name} edge batches use the original visible segments in order`);
  }
  assert(result.restored, "restoring all parts recovers the original image");
}

async function checkDiskRecovery(context, file) {
  let page = await openPage(context);
  async function replaceCache(abort) {
    await page.evaluate(async abort => {
      const scope = encodeURIComponent(new URL("wasm/prism/", location.href).pathname);
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("mz-step-" + scope);
      const handle = await directory.getFileHandle("latest.bin");
      const original = await handle.getFile();
      if (!original.size) throw Error("missing committed disk cache");
      const stream = await handle.createWritable({ keepExistingData: !abort });
      if (abort) {
        await stream.write(new Uint8Array(64));
        await stream.abort();
      } else {
        const last = new Uint8Array(await original.slice(-1).arrayBuffer());
        last[0] ^= 1;
        await stream.write({ type: "write", position: original.size - 1, data: last });
        await stream.close();
      }
    }, abort);
  }
  await replaceCache(true);
  const intact = await load(page, file);
  assert(intact.disk && !intact.parsed, "interrupted replacement preserves the last entry");
  await replaceCache(false);
  await page.close();
  page = await openPage(context);
  const recovered = await load(page, file);
  assert(recovered.parsed && !recovered.disk && recovered.parts === intact.parts, "damaged cache falls back to Prism");
  await page.close();
  console.log("✓ interrupted and corrupt OPFS cache recovery");
}

// Time the first exact read on each distinct visible part after the object-ID pass is warm.
async function measurePickCost(page) {
  return page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    await stage.setDisplayStyle("solid");
    stage.setProjection("perspective");
    stage.setController("orbit");
    stage.setStandardView("iso", false);
    await stage.captureNextFrame();
    const rect = stage.renderer.domElement.getBoundingClientRect(), hits = new Map();
    for (let row = 1; row < 12; row++) for (let col = 1; col < 12; col++) {
      const x = rect.x + col * rect.width / 12, y = rect.y + row * rect.height / 12;
      const hit = await stage.pick(x, y);
      if (hit && !hits.has(hit.partIndex)) hits.set(hit.partIndex, [x, y]);
    }
    const samples = [];
    for (const [id, [x, y]] of hits) {
      const start = performance.now();
      const hit = await stage.pick(x, y, { exact: true, triangle: true });
      if (!hit?.face || hit.partIndex !== id) throw Error("precision pick changed");
      samples.push(performance.now() - start);
    }
    if (!samples.length) throw Error("no parts picked");
    const scene = stage.picker.scene;
    const bytes = [...scene.detailGeometry.values(), ...scene.triangleGeometry.values()].reduce(
      (total, geometry) => total + geometry.getAttribute("position").array.byteLength, 0);
    samples.sort((a, b) => a - b);
    return { native: scene.nativeTriangles === true, distinctParts: samples.length, expandedPositionBytes: bytes,
      medianExactMs: samples[Math.floor(samples.length / 2)], maxExactMs: samples.at(-1) };
  });
}

// Measure full batches in a fixed view and compare the submitted indices with the original per-part mesh.
async function measureMemberStates(page) {
  // File-open finalization can still update appearance and framing after the first complete render.
  await page.waitForFunction(() => document.querySelector("#progressWrap").hidden &&
    !window.__mzViewer.stage.active.loading && !window.__mzViewer.stage.isNavigationReduced);
  return page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const model = stage.active;
    const owner = stage.viewport.geometry.batches.get(model);
    const partIds = new Map(model.parts.map(({ mesh }, id) => [mesh, id]));
    const fullBatches = owner.batches.filter(batch => batch.parts.length >= 32);
    if (!fullBatches.length) throw new Error("benchmark needs at least one full batch");
    const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const blocks = model.data.parts.flatMap(part => [part.position, part.normal, part.index, part.faceRanges].filter(Boolean));
    const geometryBytes = new Uint8Array(blocks.reduce((sum, block) => sum + block.byteLength + 4, 0));
    const lengths = new DataView(geometryBytes.buffer);
    let offset = 0;
    for (const block of blocks) {
      lengths.setUint32(offset, block.byteLength, true);
      geometryBytes.set(new Uint8Array(block.buffer, block.byteOffset, block.byteLength), offset + 4);
      offset += block.byteLength + 4;
    }
    await stage.setDisplayStyle("solid");
    stage.setProjection("perspective");
    stage.setController("orbit");
    stage.setStandardView("iso", false);
    const captures = {};
    function verifySubmittedIndices() {
      const visible = model.parts.map(({ mesh }) => mesh.visible);
      const base = model.appearance.override?.solid ?? null;
      owner.begin(base, model.appearance.outlines);
      try {
        for (const { surface, parts } of owner.batches) {
          const g = surface.geometry;
          const drawing = owner.group.visible && surface.visible;
          const start = g.drawRange.start;
          const count = drawing ? Math.min(g.drawRange.count, g.index.count - start) : 0;
          let cursor = start;
          for (const mesh of parts) {
            const wasVisible = visible[partIds.get(mesh)];
            if (!wasVisible && mesh.visible) throw new Error("hidden member was exposed");
            if (!wasVisible || mesh.visible) continue;
            if (!drawing || mesh.material !== (base ?? model.appearance.byMesh.get(mesh).material)) throw new Error("missing member or incorrect highlight material");
            const vertexOffset = (mesh.geometry.attributes.position.array.byteOffset - g.attributes.position.array.byteOffset) / 12;
            for (const index of mesh.geometry.index.array) {
              if (g.index.array[cursor++] !== index + vertexOffset) throw new Error("batched triangle index changed");
            }
          }
          if (cursor !== start + count) throw new Error("unexpected batched triangles");
        }
      } finally { owner.end(); }
      if (model.parts.some(({ mesh }, i) => mesh.visible !== visible[i])) throw new Error("visibility leaked into the pick pass");
    }
    const frame = async (label) => {
      const png = await stage.captureNextFrame();
      verifySubmittedIndices();
      captures[label] = png;
      return { draws: stage.graphicsFrame.drawCalls, triangles: stage.graphicsFrame.triangles,
        pixels: await digest(new TextEncoder().encode(png)) };
    };
    const all = await frame("all");
    const rect = stage.renderer.domElement.getBoundingClientRect();
    // Prefer members actually visible in this view. Complete the set for assemblies with occluded batches.
    const sampled = new Map();
    const membership = new Map(fullBatches.flatMap(batch => batch.parts.map(mesh => [mesh, batch])));
    for (let row = 1; row < 12 && sampled.size < 16; row++) {
      for (let col = 1; col < 12 && sampled.size < 16; col++) {
        const hit = await stage.pick(rect.left + col / 12 * rect.width, rect.top + row / 12 * rect.height);
        const batch = membership.get(hit?.mesh);
        if (batch && !sampled.has(batch)) sampled.set(batch, hit.partIndex);
      }
    }
    const visibleTargets = sampled.size;
    for (const batch of fullBatches) {
      if (sampled.size === 16) break;
      if (!sampled.has(batch)) sampled.set(batch, partIds.get(batch.parts[31]));
    }
    const targets = Array.from(sampled.values());
    stage.setPartVisible(targets[0], false);
    const hidden = await frame("hidden");
    for (const id of targets.slice(1)) stage.setPartVisible(id, false);
    const scattered = await frame("scattered");
    stage.showAllParts();
    stage.selectPart(targets[0]);
    const selected = await frame("selected");
    stage.selectPart(null);
    const restored = await frame("restored");
    if (restored.pixels !== all.pixels) throw new Error("restoring members changed the image");
    let pick = null;
    for (const [u, v] of [[0.5, 0.5], [0.45, 0.55], [0.55, 0.45]]) {
      const x = rect.left + rect.width * u, y = rect.top + rect.height * v;
      const hit = await stage.pick(x, y, { inspect: true, exact: true, triangle: true });
      if (!hit?.face || !hit.localPoint) continue;
      stage.selectPart(hit.partIndex);
      const body = await frame("body");
      stage.selectHit(hit);
      const faceHighlight = await frame("faceHighlight");
      stage.selectPart(null);
      stage.setHoveredSurface(hit);
      const hover = await frame("hover");
      stage.setHoveredSurface(null);
      stage.setPartVisible(hit.partIndex, false);
      const hiddenHit = await frame("hiddenHit");
      if ([body, faceHighlight, hover, hiddenHit].some(state => state.pixels === all.pixels)) {
        throw new Error("visible member did not respond to an inspection state");
      }
      const behind = await stage.pick(x, y, { inspect: true, exact: true, triangle: true });
      stage.showAllParts();
      if (hit.partIndex === behind?.partIndex) throw new Error("picked a hidden part");
      pick = { part: hit.partIndex, face: hit.face, triangle: hit.triangleIndex, point: hit.localPoint.toArray(),
        behind: behind?.partIndex ?? null, body, faceHighlight, hover, hiddenHit };
      break;
    }
    if (!pick) throw new Error("no exact CAD face at the benchmark pixels");
    const paths = model.data.parts.map(part => part.assemblyPath ?? null);
    const assembly = await digest(new TextEncoder().encode(JSON.stringify(paths)));
    return { captures, assembly, geometry: await digest(geometryBytes), visibleTargets, targets, all, hidden, scattered, selected, restored, pick };
  });
}

// Different opaque submission order can change depth ties in an assembly. Compare decoded
// pixels and report every discrepancy. The separated-cube fixture below requires exact images.
async function compareInspectionImage(page, referencePath, current, label) {
  const baseline = "data:image/png;base64," + (await readFile(referencePath)).toString("base64");
  await compareViewportPngs(page, baseline, current, label);
}

async function compareViewportPngs(page, baseline, current, label) {
  const result = await page.evaluate(async ([baseline, current]) => {
    const [first, second] = await Promise.all([baseline, current].map(async url => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d");
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    }));
    if (first.width !== second.width || first.height !== second.height) throw new Error("frame size changed");
    let changed = 0;
    let beyondRounding = 0;
    for (let i = 0; i < first.data.length; i += 4) {
      const diff = Math.max(Math.abs(first.data[i] - second.data[i]), Math.abs(first.data[i + 1] - second.data[i + 1]),
        Math.abs(first.data[i + 2] - second.data[i + 2]), Math.abs(first.data[i + 3] - second.data[i + 3]));
      if (diff > 0) changed++;
      if (diff > 2) beyondRounding++;
    }
    return { changed, beyondRounding, total: first.width * first.height };
  }, [baseline, current]);
  console.log(`  ${label}: ${result.changed}/${result.total} differing pixels, ${result.beyondRounding} exceed 2 channel levels`);
  // The index sequence and picked surfaces are checked exactly. Use the image to catch visible shading changes.
  assert(result.changed / result.total < 0.001 && result.beyondRounding / result.total < 0.0001,
    label + " differs at 0.1% of pixels or exceeds 2 color levels at 0.01%");
}

try {
  if (!process.argv.includes("--model-only")) {
    const page = await openPage();
    const file = await fixture();
    const first = await load(page, file, true);
    assert.equal(first.parts, 96);
    assert(first.parsed && first.chunks >= 1, JSON.stringify(first));
    if (process.argv.includes("--gpu-culling")) await verifyGpuCulling(page);
    const result = await verifyBatches(page);
    assert(result.samePixels, "batching preserves the captured opaque surfaces");
    assert(result.batched.drawCalls < result.original.drawCalls / 5);
    assert.equal(result.batched.triangles, result.original.triangles);
    assert(result.face > 0 && result.part === 0 && result.expanded === 0 && result.details === (result.native ? 0 : 1));
    assert(result.selected > result.batched.drawCalls && result.selected < result.original.drawCalls);
    assert(result.hidden && result.visible);
    await page.locator("#brandLink").click();
    // The padded fixture intentionally exceeds Prism's 32 MiB digest limit.
    const cacheFile = join(fixtureDir, "compact.stp");
    const cold = await load(page, cacheFile);
    await page.locator("#brandLink").click();
    assert(cold.parsed && cold.triangles === first.triangles);
    const warm = await load(page, cacheFile);
    assert(!warm.parsed && warm.parts === first.parts && warm.triangles === first.triangles, "reopen skips the CAD engine");
    console.log(`✓ 96-part STEP: ${result.original.drawCalls} → ${result.batched.drawCalls} draws, identical PNG, exact face and visibility`);
    if (process.argv.includes("--disk-reopen")) await checkDiskRecovery(page.context(), cacheFile);
    console.log(`✓ session cache: ${cold.openMs} ms first open, ${warm.openMs} ms reopen`);
    await page.locator("#brandLink").click();
    await page.locator("#cadQualitySelect").evaluate((select) => {
      select.value = "fast";
      select.dispatchEvent(new Event("change"));
    });
    assert((await load(page, cacheFile)).parsed, "a different tessellation preset must parse again");
    await page.close();
  }
  const model = arg("model");
  if (model) {
    let real = await openPage();
    let coldStates;
    if (process.argv.includes("--cancel-stream")) await cancelDuringStream(real, model);
    const cold = await load(real, model, true, process.argv.includes("--check-stream"));
    if (process.argv.includes("--check-stream")) {
      assert(cold.initialParts < cold.parts && cold.initialTriangles > 0 && cold.openMs < cold.completeMs);
      console.log("✓ drawable partial frame and exact face selection survive completion");
    }
    const shared = await real.evaluate(() => {
      const { active, activeData } = window.__mzViewer.stage;
      if (!activeData) return null; // Allows the same benchmark to run against the earlier build.
      return activeData === active.data && activeData.parts.length === active.parts.length &&
        active.parts.every(({ mesh }, index) => {
          const source = activeData.parts[index];
          return source.position === mesh.geometry.getAttribute("position").array &&
            source.index === (mesh.geometry.index?.array ?? null) &&
            (source.normal === null || source.normal === mesh.geometry.getAttribute("normal").array);
        });
    });
    if (shared !== null) assert(shared, "the rendered CAD parts borrow the canonical CPU arrays");
    if (offline) assert(cold.parsed && cold.triangles > 0, "the real STEP parsed from the cached engine while offline");
    if (process.argv.includes("--gpu-culling")) await verifyGpuCulling(real);
    if (process.argv.includes("--measure-picks")) console.log("Exact picks", await measurePickCost(real));
    if (process.argv.includes("--check-edge-visibility")) await checkEdgeVisibility(real);
    if (process.argv.includes("--member-states")) {
      const states = await measureMemberStates(real);
      const { captures, ...metrics } = states;
      coldStates = metrics;
      console.log("Member states", JSON.stringify(metrics));
      if (arg("save-states")) {
        await writeFile(arg("save-states"), JSON.stringify(metrics, null, 2));
        for (const [label, url] of Object.entries(captures)) {
          await writeFile(arg("save-states") + "." + label + ".png", Buffer.from(url.split(",")[1], "base64"));
        }
      }
      const reference = arg("compare-states");
      if (reference) {
        const before = JSON.parse(await readFile(reference, "utf8"));
        assert.deepEqual(states.targets, before.targets);
        assert(states.visibleTargets > 0);
        assert.notEqual(states.scattered.pixels, states.all.pixels);
        for (const key of ["part", "face", "triangle", "point", "behind"]) assert.deepEqual(states.pick[key], before.pick[key]);
        for (const key of ["body", "faceHighlight", "hover", "hiddenHit"]) {
          await compareInspectionImage(real, reference + "." + key + ".png", captures[key], key);
          assert.equal(states.pick[key].triangles, before.pick[key].triangles);
        }
        assert.equal(states.geometry, before.geometry);
        if (before.assembly !== undefined) assert.equal(states.assembly, before.assembly, "assembly paths match the baseline");
        for (const name of ["all", "hidden", "scattered", "selected", "restored"]) {
          if (name === "all" || name === "restored") assert.equal(states[name].pixels, before[name].pixels, name + " image");
          else await compareInspectionImage(real, reference + "." + name + ".png", captures[name], name);
          assert.equal(states[name].triangles, before[name].triangles, name + " triangles");
        }
        assert(states.pick.body.draws <= states.all.draws + 1);
        for (const key of ["hover", "faceHighlight"]) assert(states.pick[key].draws <= states.all.draws + 3);
        assert.equal(states.all.draws, before.all.draws);
        assert(states.hidden.draws <= states.all.draws && states.scattered.draws <= states.all.draws);
        assert(states.selected.draws <= states.all.draws + 1);
      }
    }
    let reloaded;
    if (!process.argv.includes("--single-open")) {
      await real.locator("#brandLink").click();
      reloaded = await load(real, model);
    }
    let fromDisk;
    if (process.argv.includes("--disk-reopen")) {
      const context = real.context();
      await real.close();
      real = await openPage(context);
      fromDisk = await load(real, model, true);
      fromDisk.cacheBytes = await real.evaluate(async () => {
        const scope = encodeURIComponent(new URL("wasm/prism/", location.href).pathname);
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("mz-step-" + scope);
        return (await (await dir.getFileHandle("latest.bin")).getFile()).size;
      });
      assert(fromDisk.cacheBytes > 0 && fromDisk.cacheBytes <= 96 * 1024 * 1024);
      assert(fromDisk.disk && !fromDisk.parsed && fromDisk.parts === cold.parts && fromDisk.triangles === cold.triangles,
        "fresh tab restores the complete STEP without starting Prism");
      if (coldStates) {
        const reopened = await measureMemberStates(real);
        assert.deepEqual(reopened.geometry, coldStates.geometry);
        assert.equal(reopened.assembly, coldStates.assembly, "OPFS preserves occurrence paths and product names");
        for (const key of ["part", "face", "triangle", "point", "behind"]) assert.deepEqual(reopened.pick[key], coldStates.pick[key]);
        assert.equal(reopened.all.pixels, coldStates.all.pixels);
      }
    }
    const batch = await real.evaluate(async () => {
      const { stage } = window.__mzViewer;
      await stage.setDisplayStyle("solid");
      await stage.captureNextFrame();
      const batched = stage.graphicsFrame;
      const active = stage.active;
      const batches = stage.viewport?.geometry?.batches ?? stage.viewport?.batches ?? stage.cadSurfaces;
      const surfaces = batches?.get(active);
      if (surfaces) batches.delete(active);
      await stage.captureNextFrame();
      const original = stage.graphicsFrame;
      if (surfaces) batches.set(active, surfaces);
      return { original: original.drawCalls, batched: batched.drawCalls, triangles: batched.triangles };
    });
    console.log({ cold, reloaded, fromDisk, surfaceDraws: batch });
    if (process.argv.includes("--check-stream")) {
      await real.evaluate(async () => {
        const { stage } = window.__mzViewer;
        stage.removeModel(stage.active.id);
        await stage.captureNextFrame();
        const { trackedPages, residentBytes } = stage.graphicsFrame.load;
        if (trackedPages || residentBytes) throw Error("STEP removal left registered or resident pages");
      });
      console.log("✓ completed STEP releases all registered pages and resident bytes");
    }
    await real.context().close();
  }
  assert.deepEqual(errors, [], "no browser or network errors");
} finally {
  await browser.close();
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true });
}
