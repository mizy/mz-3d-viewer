/** Exercise desktop assembly selection in the WebGPU app, with optional large STEP timings. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";

const arg = key => process.argv.find(value => value.startsWith(`--${key}=`))?.slice(key.length + 3);
const url = arg("url") ?? "http://localhost:8899/";
const offline = process.argv.includes("--offline");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1295, height: 888 },
  serviceWorkers: offline ? "allow" : "block", reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", event => errors.push(event.message));
page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
const popup = page.locator("#contextMenu");
const fixture = {
  name: "layered-parts.obj", mimeType: "text/plain", buffer: Buffer.from(`
o Rear
v -5 -4 0
v 5 -4 0
v -5 4 0
f 1 2 3
o Front
v -1.5 -1.5 4
v 1.5 -1.5 4
v 1.5 1.5 4
v -1.5 1.5 4
f 4 5 6 7
o Side
v 7 -1 2
v 9 -1 2
v 8 1 2
f 8 9 10
`)
};

async function load(file) {
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.__mzViewer.stage.active && document.querySelector("#progressWrap").hidden,
    null, { timeout: 180_000 });
}

async function selected() {
  return page.evaluate(() => {
    const model = window.__mzViewer.stage.active;
    return [...model.selectedParts].map(i => model.parts[i].mesh.name).sort();
  });
}

async function startBox() {
  await openTool(page, "#entitiesBtn");
  await page.locator("#entityRegionSelect").click();
  await page.locator("#regionNotice").waitFor({ state: "visible" });
}

async function drag(start, end, crossing) {
  await page.mouse.move(...start);
  await page.mouse.down();
  await page.mouse.move(...end, { steps: 4 });
  assert(await page.locator("#regionRectangle").isVisible());
  assert.equal(await page.locator("#regionRectangle").evaluate(node => node.classList.contains("crossing")), crossing);
  await page.mouse.up();
  await page.locator("#regionNotice").waitFor({ state: "hidden" });
}

async function overlappingMenu(x, y) {
  await page.mouse.click(x, y, { button: "right" });
  await popup.getByRole("menuitem", { name: "选择其他部件…", exact: true }).click();
  return popup.getByRole("menuitem").allTextContents();
}

async function testFixture() {
  await load(fixture);
  const { front, beyond, origin, before } = await page.evaluate(async () => {
    const s = window.__mzViewer.stage;
    s.setStandardView("front", false);
    await s.captureNextFrame();
    const rect = s.renderer.domElement.getBoundingClientRect();
    const project = (x, y, z) => {
      const clip = s.camera.position.clone().set(x, y, z).project(s.camera);
      return [Math.round(rect.left + rect.width * (clip.x + 1) / 2), Math.round(rect.top + rect.height * (1 - clip.y) / 2)];
    };
    return { front: [project(-1.65, 1.65, 4), project(1.65, -1.65, 4)],
      beyond: [project(3, 2.6, 0), project(4, 1.7, 0)], origin: project(-0.75, -0.75, 4), before: s.camera.position.toArray() };
  });
  await startBox();
  await drag(front[0], front[1], false);
  assert.deepEqual(await selected(), ["Front"], "left-to-right only selects objects fully inside the box");
  await startBox();
  await drag(front[1], front[0], true);
  assert.deepEqual(await selected(), ["Front", "Rear"], "right-to-left includes geometry crossing the rectangle");
  await startBox();
  await page.keyboard.down("Control");
  await drag(front[0], front[1], false);
  await page.keyboard.up("Control");
  assert.deepEqual(await selected(), ["Rear"], "Ctrl inverts membership only inside the rectangle");
  await startBox();
  await drag(beyond[1], beyond[0], true);
  assert.deepEqual(await selected(), [], "a rectangle over a triangular mesh's empty bounding-box corner selects nothing");
  assert.deepEqual(await page.evaluate(() => window.__mzViewer.stage.camera.position.toArray()), before, "drag does not rotate the camera");

  assert.deepEqual(await overlappingMenu(...origin), ["Front", "Rear"]);
  await popup.getByRole("menuitem", { name: "Rear", exact: true }).click();
  assert.deepEqual(await selected(), ["Rear"], "choose an occluded object without changing visibility");
  assert(await page.evaluate(() => window.__mzViewer.stage.active.parts.every(p => p.mesh.visible)));
  await page.evaluate(() => window.__mzViewer.stage.setSections([{ axis: "z", ratio: 0.5, reversed: false }]));
  assert.deepEqual(await overlappingMenu(...origin), ["Rear"], "clipped surfaces do not appear in the list");
  await page.keyboard.press("Escape");
  await startBox();
  await drag(front[1], front[0], true);
  assert.deepEqual(await selected(), ["Rear"], "box selection follows the same section clipping");
  await page.evaluate(() => window.__mzViewer.stage.setSections([]));
  console.log("✓ exact window/crossing selection, Ctrl invert, select behind and section clipping");
}

async function compareRayQueries(page) {
  return page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const model = stage.active;
    const rect = stage.renderer.domElement.getBoundingClientRect();
    const pixels = [];
    for (let row = 3; row <= 9; row++) for (let col = 3; col <= 9; col++) {
      pixels.push([rect.left + rect.width * col / 12, rect.top + rect.height * row / 12]);
    }
    const sources = model.parts.map(({ mesh }) => ({
      mesh, raycast: mesh.raycast, ownRaycast: Object.hasOwn(mesh, "raycast")
    }));
    function query(reference = false) {
      const times = [];
      if (reference) for (const { mesh, raycast } of sources) mesh.raycast = function (...args) {
        return raycast.apply(this, args);
      };
      try {
        const hits = pixels.map(([x, y]) => {
          const start = performance.now();
          const parts = stage.partsAt(x, y);
          if (parts.length) times.push(performance.now() - start);
          return parts.map(part => [part.modelId, part.index, part.distance]);
        });
        return { hits, times };
      } finally {
        if (reference) for (const { mesh, raycast, ownRaycast } of sources) {
          if (ownRaycast) mesh.raycast = raycast;
          else delete mesh.raycast;
        }
      }
    }
    function assertEqual(reference, candidate, state) {
      for (const [i, expected] of reference.hits.entries()) {
        if (JSON.stringify(candidate.hits[i]) !== JSON.stringify(expected)) {
          throw Error(`${state} ray ${i} changed part identity, order or distance`);
        }
      }
    }
    function stats(times) {
      const sorted = [...times].sort((a, b) => a - b);
      return { medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: sorted[Math.ceil(sorted.length * .95) - 1],
        maxMs: sorted.at(-1) };
    }
    await stage.setDisplayStyle("solid");
    const camera = stage.captureCameraView();
    const reference = query(true);
    const first = query();
    const repeated = query();
    const referenceRepeat = query(true);
    assertEqual(reference, first, "perspective first pass");
    assertEqual(referenceRepeat, repeated, "perspective repeated pass");
    const front = first.hits.find(parts => parts.length > 1)?.[0];
    if (!front) throw Error("overlap comparison requires two parts on one ray");
    stage.setPartVisible(front[1], false);
    const hidden = query();
    assertEqual(query(true), hidden, "one source occurrence hidden");
    if (hidden.hits.some(parts => parts.some(([modelId, index]) => modelId === front[0] && index === front[1]))) {
      throw Error("a hidden part appeared in the overlap list");
    }
    stage.setPartVisible(front[1], true);
    stage.setProjection("orthographic");
    stage.setSections([{ axis: "y", ratio: .51, reversed: false }]);
    await stage.captureNextFrame();
    const clipped = query();
    assertEqual(query(true), clipped, "orthographic section");
    stage.setSections([]);
    stage.setExplode(.22, false);
    while (stage.explodePlanning) await new Promise(requestAnimationFrame);
    await stage.captureNextFrame();
    const exploded = query();
    assertEqual(query(true), exploded, "exploded parts");
    stage.setExplode(0, false);
    stage.restoreCameraView(camera);
    return {
      points: pixels.length, pointsWithHits: first.times.length, deepest: Math.max(...first.hits.map(parts => parts.length)),
      reference: stats([...reference.times, ...referenceRepeat.times]), first: stats(first.times), repeated: stats(repeated.times),
      clippedHits: clipped.times.length, explodedHits: exploded.times.length
    };
  });
}

async function measureLarge(file) {
  await page.locator("#brandLink").click();
  await load(file);
  const rays = await compareRayQueries(page);
  console.log("Overlap ray queries", JSON.stringify(rays));
  const result = await page.evaluate(async () => {
    const s = window.__mzViewer.stage, model = s.active;
    await s.setDisplayStyle("solid");
    s.setGraphicsMode("quality");
    await s.captureNextFrame();
    const base = s.graphicsFrame;
    const rect = s.renderer.domElement.getBoundingClientRect();
    const owner = s.viewport.geometry.batches.get(model);
    const begin = owner.begin;
    const pixelBytes = async url => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = new OffscreenCanvas(img.width, img.height);
      const graphics = canvas.getContext("2d");
      graphics.drawImage(img, 0, 0);
      return graphics.getImageData(0, 0, img.width, img.height).data;
    };
    const cases = [];
    for (const [name, x, y] of [["full", 0.99, 0.99], ["partial", 0.62, 0.57]]) {
      const start = performance.now();
      s.selectRegion({ x0: rect.left + x * rect.width, y0: rect.top + y * rect.height,
        x1: rect.left + 1, y1: rect.top + 1, mode: "replace" });
      const selectMs = performance.now() - start;
      const rendered = await s.captureNextFrame();
      const optimized = s.graphicsFrame;
      owner.begin = function (material, outlines) { begin.call(this, material, outlines); };
      let reference;
      try { reference = await s.captureNextFrame(); }
      finally { owner.begin = begin; }
      const unbatched = s.graphicsFrame;
      const [actualPixels, priorPixels] = await Promise.all([pixelBytes(rendered), pixelBytes(reference)]);
      let changedPixels = 0;
      for (let i = 0; i < actualPixels.length; i += 4) {
        const change = Math.max(Math.abs(actualPixels[i] - priorPixels[i]), Math.abs(actualPixels[i + 1] - priorPixels[i + 1]),
          Math.abs(actualPixels[i + 2] - priorPixels[i + 2]));
        if (change > 8) changedPixels++;
      }
      cases.push({ name, selected: model.selectedParts.size, selectMs, optimized, unbatched, changedPixels });
    }
    return { parts: model.parts.length, base, cases };
  });
  console.log("Large selection", JSON.stringify(result));
  assert(result.cases[0].selected >= Math.min(500, Math.ceil(result.parts * 0.8)) &&
    rays.deepest > 1 && rays.pointsWithHits > 10 && rays.clippedHits > 0 && rays.explodedHits > 0);
  assert(result.cases[1].selected > 1 && result.cases[1].selected < result.cases[0].selected, "partial selection exercises split batches");
  for (const resultCase of result.cases) {
    assert(resultCase.optimized.drawCalls < resultCase.unbatched.drawCalls / 4, "bulk outlines keep the CAD draw batches");
    assert.equal(resultCase.optimized.triangles, resultCase.unbatched.triangles);
    const pixels = resultCase.optimized.width * resultCase.optimized.height;
    assert(resultCase.changedPixels <= pixels * 0.0001, "batched selection matches the reference shading and outline");
  }
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  if (offline) {
    await page.waitForFunction(() => navigator.serviceWorker.controller && window.__mzViewer.cadEngine().status === "ready",
      null, { timeout: 90000 });
    const session = await context.newCDPSession(page);
    await session.send("Network.clearBrowserCache");
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  }
  await testFixture();
  if (arg("model")) await measureLarge(arg("model"));
  assert.deepEqual(errors, [], "browser and network errors");
} finally {
  await browser.close();
}
