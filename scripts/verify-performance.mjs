/** Test the navigation profiles on WebGPU. Pass --model=/path/to/model.step to benchmark another file. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";

const arg = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const url = arg("url") ?? "http://localhost:8899/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, serviceWorkers: "block" });
const errors = [];

function trackErrors(page) {
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  page.on("requestfailed", (request) => { if (request.failure()?.errorText !== "net::ERR_ABORTED") errors.push(request.url()); });
}
trackErrors(page);

async function load(file) {
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => {
    const { stage } = window.__mzViewer;
    return document.getElementById("progressWrap").hidden && stage.active && (!stage.active.hasCadEdges || stage.active.edges?.visible) && stage.graphicsFrame?.drawCalls > 0;
  }, null, { timeout: 60_000 });
  await rest();
}

async function rest() {
  await page.waitForFunction(() => {
    const { stage } = window.__mzViewer;
    return !stage.isNavigationReduced && stage.graphicsFrame?.reduced === false;
  });
}

async function cameraView() {
  return page.evaluate(() => {
    const view = window.__mzViewer.stage.captureCameraView();
    return {
      projection: view.projection, controller: view.controller, zoom: view.zoom,
      pose: [...view.position.toArray(), ...view.rotation.toArray(), ...view.target.toArray()]
    };
  });
}

async function setMode(mode) {
  await openTool(page, "#sidebarToggle");
  const details = page.locator("#graphicsDetails");
  if (await details.getAttribute("open") === null) await details.locator("summary").click();
  await page.locator("#graphicsMode").selectOption(mode);
  await page.waitForFunction(() => document.getElementById("graphicsResolution").textContent === "2880 × 1800 px");
  await page.keyboard.press("Escape");
}

async function movingFrame() {
  const frame = await page.waitForFunction(() => {
    const frame = window.__mzViewer.stage.graphicsFrame;
    return frame?.reduced ? frame : false;
  });
  return frame.jsonValue();
}

async function makeAssembly() {
  const box = await readFile(new URL("../samples/gltf/Box.glb", import.meta.url));
  const jsonLength = box.readUInt32LE(12);
  const gltf = JSON.parse(box.subarray(20, 20 + jsonLength).toString());
  gltf.buffers[0].uri = `data:application/octet-stream;base64,${box.subarray(28 + jsonLength).toString("base64")}`;
  gltf.nodes = Array.from({ length: 288 }, (_, index) => ({ mesh: 0, translation: [index % 12 * 1.4, Math.floor(index / 12) * 1.4, 0] }));
  gltf.scenes[gltf.scene].nodes = gltf.nodes.map((_, index) => index);
  return { name: "288-part.gltf", mimeType: "model/gltf+json", buffer: Buffer.from(JSON.stringify(gltf)) };
}

async function compareProfiles() {
  // Use the same framing and controller even if the UI test changed projection or zoom.
  await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    stage.setController("orbit");
    stage.setProjection("perspective");
    stage.setStandardView("iso", false);
  });
  await rest();
  return page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const start = stage.captureCameraView();
    const percentile = (values, fraction) => values.sort((a, b) => a - b)[Math.ceil(fraction * values.length) - 1];
    const median = (values) => percentile(values, 0.5);
    const nextFrame = () => new Promise(requestAnimationFrame);
    const results = {};
    const { backend } = stage.renderer;
    const trackTimestamp = backend.trackTimestamp;
    const gpuTiming = backend.device.features.has("timestamp-query");
    try {
      for (const mode of ["performance", "quality", "quality", "performance"]) {
        stage.setGraphicsMode(mode);
        stage.restoreCameraView(start);
        let previousFrame = await nextFrame();
        const frames = [];
        const times = [];
        const frameIntervals = [];
        for (let index = 0; index < 52; index++) {
          if (index === 12) backend.trackTimestamp = gpuTiming;
          stage.rotateView(0.006, 0.002);
          const frameTime = await nextFrame();
          if (index >= 12) {
            frames.push(stage.graphicsFrame);
            times.push(stage.graphicsFrame.cpuMs);
            frameIntervals.push(frameTime - previousFrame);
          }
          previousFrame = frameTime;
        }
        const result = results[mode] ??= { frames: [], times: [], frameIntervals: [], gpuTimes: [] };
        if (gpuTiming) {
          // Resolve once after rotation so GPU readback never stalls a sampled frame.
          await stage.renderer.resolveTimestampsAsync("render");
          backend.trackTimestamp = false;
          const totals = new Map();
          for (const [uid, ms] of backend.timestampQueryPool.render.timestamps) {
            // Three groups render passes by the :f<frame> suffix.
            const frame = uid.split(":f").at(-1);
            totals.set(frame, (totals.get(frame) ?? 0) + ms);
          }
          result.gpuTimes.push(...totals.values());
        }
        result.frames.push(...frames);
        result.times.push(...times);
        result.frameIntervals.push(...frameIntervals);
      }
    } finally {
      backend.trackTimestamp = trackTimestamp;
      stage.restoreCameraView(start);
      stage.setGraphicsMode("auto");
    }
    return Object.fromEntries(Object.entries(results).map(([mode, { frames, times, frameIntervals, gpuTimes }]) => [mode, {
      drawCalls: median(frames.map((frame) => frame.drawCalls)),
      triangles: median(frames.map((frame) => frame.triangles)),
      pixels: frames[0].width * frames[0].height,
      submitMs: Number(median(times).toFixed(2)),
      gpuRenderMs: gpuTimes.length ? Number(median(gpuTimes).toFixed(2)) : null,
      frameIntervalMedianMs: Number(median(frameIntervals).toFixed(2)),
      frameIntervalP95Ms: Number(percentile(frameIntervals, 0.95).toFixed(2))
    }]));
  });
}

async function verifyTouchPerformance() {
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, serviceWorkers: "block"
  });
  trackErrors(mobile);
  try {
    await mobile.goto(url);
    await mobile.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
    await mobile.locator("#demoBtn").tap();
    await openTool(mobile, "#sidebarToggle", "tap");
    await mobile.locator("#graphicsDetails summary").tap();
    await mobile.locator("#graphicsMode").selectOption("performance");
    await mobile.locator("#sidebarClose").tap();

    const session = await mobile.context().newCDPSession(mobile);
    const touch = (type, points) => session.send("Input.dispatchTouchEvent", {
      type, touchPoints: points.map(([x, y], id) => ({ x, y, id }))
    });
    await touch("touchStart", [[155, 400], [235, 400]]);
    for (let step = 1; step <= 8; step++) {
      await touch("touchMove", [[155 - step * 3, 400], [235 + step * 3, 400]]);
    }
    await mobile.waitForFunction(() => {
      const { graphicsFrame: frame } = window.__mzViewer.stage;
      return frame.reduced && frame.width === 390 && frame.height === 844;
    }, null, { timeout: 3000 });
    await touch("touchEnd", []);
    await mobile.waitForFunction(() => {
      const { graphicsFrame: frame, isNavigationReduced } = window.__mzViewer.stage;
      return !isNavigationReduced && !frame.reduced && frame.width === 585 && frame.height === 1266;
    }, null, { timeout: 3000 });
    const calls = await mobile.evaluate(() => window.__mzViewer.stage.renderer.info.render.calls);
    await mobile.waitForTimeout(300);
    assert.equal(await mobile.evaluate(() => window.__mzViewer.stage.renderer.info.render.calls), calls);
    console.log("✓ touch pinch reduces mobile resolution, restores full detail and returns to idle");
  } finally {
    await mobile.close();
  }
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  await load(new URL("../samples/step/cube-10x10.stp", import.meta.url).pathname);
  await setMode("quality");
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -180);
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.graphicsFrame.reduced), false);
  await setMode("performance");
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -180);
  const low = await movingFrame();
  assert(await page.evaluate(() => window.__mzViewer.stage.active.edges.parent.visible), "CAD boundaries remain drawn during reduced navigation");
  assert.deepEqual([low.width, low.height, low.reconstruction], [2880, 1800, "native"], "CAD edges stay native");
  await page.evaluate(() => window.__mzViewer.stage.materials.setDisplayStyle("solid"));
  await rest();
  await page.mouse.wheel(0, -100);
  const solid = await movingFrame();
  assert.deepEqual([solid.width, solid.height, solid.reconstruction], [1440, 900, "fsr1"]);
  assert.deepEqual([solid.outputWidth, solid.outputHeight], [2880, 1800]);
  const { picked, size } = await page.evaluate(async () => {
    const { stage, capture } = window.__mzViewer;
    const hit = await stage.pick(720, 450, { exact: true, inspect: true, pointAtPress: true });
    const image = new Image();
    image.src = await capture();
    await image.decode();
    return { picked: hit?.localPoint !== null && hit?.modelId === stage.active.id, size: [image.width, image.height] };
  });
  assert(picked, "explicit inspection continues at full pick resolution");
  assert.deepEqual(size, [2880, 1800], "capture is full resolution during motion");
  await page.evaluate(() => window.__mzViewer.stage.materials.setDisplayStyle("edges"));
  await rest();
  assert(await page.evaluate(() => window.__mzViewer.stage.graphicsFrame.drawCalls > 2), "model edges return after motion");
  const calls = await page.evaluate(() => window.__mzViewer.stage.renderer.info.render.calls);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.renderer.info.render.calls), calls, "restoration does not leave a render loop");
  await page.reload();
  await page.waitForFunction(() => window.__mzViewer?.stage.graphicsMode === "performance");
  console.log("✓ quality and performance profiles, pick, full-resolution capture, idle and preference");

  await page.locator("#demoBtn").click();
  await page.selectOption("#pickMode", "body");
  await page.locator("label:has(#projectionOrthographic)").click();
  await openTool(page, "#sidebarToggle");
  await page.locator("#cameraDetails summary").click();
  await page.locator("#controllerSelect").selectOption("arcball");
  await page.keyboard.press("Escape");
  await page.mouse.move(720, 450);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(780, 485, { steps: 8 });
  await page.mouse.up({ button: "right" });
  await rest();
  const saved = await cameraView();
  await openTool(page, "#sidebarToggle");
  await page.locator("#viewName").fill("装配检查");
  await page.getByRole("button", { name: "保存检查视图" }).click();
  await page.locator("#controllerSelect").selectOption("trackball");
  await page.keyboard.press("Escape");
  await page.locator("label:has(#projectionPerspective)").click();
  await page.locator("#navCube").press("1");
  await movingFrame();
  await rest();
  await openTool(page, "#sidebarToggle");
  await page.locator("#recallViewBtn").click();
  assert.equal(await page.locator("#controllerSelect").inputValue(), "arcball");
  assert(await page.locator("#projectionOrthographic").isChecked());
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const recalled = await cameraView();
  assert.equal(recalled.zoom, saved.zoom);
  assert(recalled.pose.every((value, index) => Math.abs(value - saved.pose[index]) < 1e-6), "recall restores panned camera and target");
  await openTool(page, "#sidebarToggle");
  await page.locator("#deleteViewBtn").click();
  assert(await page.locator("#savedViewActions").isHidden());
  await page.keyboard.press("Escape");
  console.log("✓ save, recall and delete a panned orthographic Arcball view across controller changes");

  await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    stage.isolatePart(0);
    stage.setVisible(stage.active.id, false);
  });
  await load(new URL("../samples/stl/cube-10x10.stl", import.meta.url).pathname);
  await page.mouse.click(400, 220, { button: "right" });
  await page.getByRole("menuitem", { name: "显示全部" }).click();
  assert(await page.evaluate(() => window.__mzViewer.stage.modelList.every(({ root, parts }) =>
    root.visible && parts.every(({ mesh }) => mesh.visible))), "show all restores hidden parts of inactive models too");
  await page.locator("#brandLink").click();
  console.log("✓ show all restores parts across two models");

  await load(await makeAssembly());
  await setMode("auto");
  await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    stage.setController("orbit");
    stage.setProjection("perspective");
    stage.setStandardView("iso", false);
  });
  await page.waitForFunction(() => window.__mzViewer.stage.graphicsFrame.drawCalls >= 250);
  const automatic = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const widths = [];
    // Delay consecutive animation ticks to reproduce pressure even on fast GPUs.
    for (let i = 0; i < 6; i++) {
      stage.rotateView(0.006, 0.002);
      await new Promise(requestAnimationFrame);
      widths.push(stage.graphicsFrame.width);
      const until = performance.now() + 35;
      while (performance.now() < until) { /* simulate a busy main thread */ }
    }
    return { widths, route: stage.graphicsFrame.budget.route };
  });
  const { widths } = automatic;
  assert.equal(automatic.route, "pixels", "pixel pressure on small meshes does not start geometry work");
  assert.deepEqual(widths.slice(0, 3), [2880, 2880, 2880], "large scenes start sharp");
  assert.equal(widths.at(-1), 1440, "sustained slow frames lower automatic resolution");
  await rest();
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.graphicsFrame.budget.route), "full");
  console.log("✓ automatic navigation on 288 mesh instances");
  const assemblyResults = await compareProfiles();
  assert(assemblyResults.quality.drawCalls >= 250 && assemblyResults.performance.drawCalls >= 140);
  assert.equal(assemblyResults.performance.drawCalls, assemblyResults.quality.drawCalls + 2, "EASU and RCAS");
  assert(assemblyResults.performance.pixels < assemblyResults.quality.pixels);
  console.table(assemblyResults);

  const model = arg("model");
  if (model) {
    await page.locator("#brandLink").click();
    await load(model);
    const stats = await page.evaluate(() => {
      const { active } = window.__mzViewer.stage;
      return { parts: active.parts.length, modelTriangles: active.stats.triangles };
    });
    console.log(`STEP benchmark (${stats.parts} parts, ${stats.modelTriangles} model triangles)`);
    console.table(await compareProfiles());
    if (process.argv.includes("--check-edge-visibility")) {
      await page.evaluate(() => {
        const { stage } = window.__mzViewer;
        const model = stage.active;
        const batch = stage.viewport.geometry.edgeBatches.get(model);
        if (!batch) throw Error("the benchmark needs a packed CAD edge assembly");
        const index = model.parts.findIndex(({ mesh }) => mesh.matrixWorld === batch.members[0].matrixWorld);
        if (index < 0) throw Error("missing source part for the packed edge");
        stage.setPartVisible(index, false);
        window.edgeComparisonBatch = batch;
      });
      try {
        const packed = await compareProfiles();
        await page.evaluate(() => {
          const { stage } = window.__mzViewer;
          stage.viewport.geometry.edgeBatches.delete(stage.active);
        });
        const individual = await compareProfiles();
        console.log("STEP rotation after hiding a packed part");
        for (const mode of ["performance", "quality"]) {
          assert(packed[mode].drawCalls < individual[mode].drawCalls);
          assert.equal(packed[mode].triangles, individual[mode].triangles);
        }
        console.table({ packed: packed.performance, individual: individual.performance });
      } finally {
        await page.evaluate(() => {
          const { stage } = window.__mzViewer;
          stage.viewport.geometry.edgeBatches.set(stage.active, window.edgeComparisonBatch);
          stage.showAllParts();
          delete window.edgeComparisonBatch;
        });
      }
    }
  }
  await verifyTouchPerformance();
  assert.deepEqual(errors, [], "no browser or network errors");
} finally {
  await browser.close();
}
