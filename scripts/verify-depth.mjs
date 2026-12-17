/** Two opaque faces 0.01 mm apart on a phone-sized part. The green front face must win every depth test. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const url = option("url") ?? "http://localhost:8899/";
const browser = await chromium.launch({ channel: "chrome", headless: true, args: chromeGpuArgs });
const page = await browser.newPage({ viewport: { width: 960, height: 720 }, reducedMotion: "reduce", serviceWorkers: "block" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });

async function checkGt8CloseUp(file) {
  const square = "WJ-AE085-SQUARE-DECO_1";
  const circle = "WJ-AE085-CIRCLE-DECO_1";
  const points = [[505, 250], [550, 258], [465, 250], [645, 480], [800, 725]];
  await page.locator("#brandLink").click();
  await page.setViewportSize({ width: 1295, height: 888 });
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.edges && document.querySelector("#progressWrap").hidden,
    null, { timeout: 180_000 });
  const surfaces = await page.evaluate(async points => {
    const { stage } = window.__mzViewer;
    const cover = stage.active.parts.findIndex(part => part.mesh.name === "DECO-FOR-DESIGN-0925");
    if (cover < 0) throw Error("The GT8 close-up needs the original design cover and both camera trims");
    stage.setPartVisible(cover, false);
    stage.setController("orbit");
    stage.setProjection("perspective");
    stage.setGraphicsMode("quality");
    const view = stage.captureCameraView();
    // Camera pose from the reported close-up, including its slight tilt.
    view.position.set(8.4129422642, 28.7102707338, -95.1104013712);
    view.rotation.set(0.0000388936, 0.9999044762, 0.0135189342, -0.0028766950);
    view.target.set(8.9506482095, 26.1828563255, -1.6611265249);
    const surfaces = [];
    for (const zoom of [1, 0.98, 1.02]) {
      const position = view.position.clone().sub(view.target).multiplyScalar(zoom).add(view.target);
      stage.restoreCameraView({ ...view, position });
      const image = new Image();
      image.src = await stage.captureNextFrame();
      await image.decode();
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d");
      ctx.drawImage(image, 0, 0);
      const canvas = stage.renderer.domElement;
      const scale = image.width / canvas.clientWidth;
      for (const [x, y] of points) {
        const rgb = [...ctx.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data].slice(0, 3);
        const hit = await stage.pick(x, y, { exact: true, triangle: true });
        surfaces.push({ zoom, x, y, rgb, name: hit?.mesh.name, z: hit?.localPoint?.z });
      }
    }
    stage.restoreCameraView(view);
    return surfaces;
  }, points);
  assert(surfaces.every(({ rgb }) => Math.min(...rgb) > 35 && Math.max(...rgb) - Math.min(...rgb) < 16),
    "gold trim must stay behind the square trim at the overlapping pixels: " + JSON.stringify(surfaces));
  const wrongHits = surfaces.filter(hit => hit.name !== square || !(Math.abs(hit.z + 12.08) < 0.0001));
  assert.deepEqual(wrongHits, [], "the visible trim and exact source depth must agree");
  const hidePart = page.getByRole("menuitem", { name: "隐藏此部件", exact: true });
  await page.mouse.click(...points[0], { button: "right" });
  await hidePart.waitFor({ timeout: 5000 });
  assert.equal(await page.locator(".context-menu-title").textContent(), square);
  await hidePart.click();
  await page.mouse.click(...points[0], { button: "right" });
  await hidePart.waitFor({ timeout: 5000 });
  assert.equal(await page.locator(".context-menu-title").textContent(), circle, "hiding the square reveals the real round trim");
  console.log("✓ GT8 close-up retains the source depth, resolves both colors, and right-clicks both trims");
}

async function checkGt8Lettering() {
  const samples = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    for (const name of ["WJ-AE085-CIRCLE-DECO_1", "WJ-AE085-SQUARE-DECO_1", "DECO-FOR-DESIGN-0925"]) {
      stage.setPartVisible(stage.active.parts.findIndex(part => part.mesh.name === name), false);
    }
    await stage.setDisplayStyle("edges");
    const view = stage.captureCameraView();
    // The reported shot is closer and tilted enough for offscreen bounds to cross the eye plane.
    view.position.set(-1.5544213286, 9.5174566168, -15.3004198856);
    view.target.set(-2.3752799978, 15.1101801072, -4.1778790611);
    view.rotation.set(0.0084817592, 0.9724542961, -0.2301662854, 0.0358354966);
    stage.restoreCameraView(view);
    await stage.captureNextFrame();
    const box = stage.renderer.domElement.getBoundingClientRect();
    const points = [];
    for (const [x, y] of [[411, 183], [410, 183], [407, 184]]) {
      const hit = await stage.pick(x, y, { exact: true, triangle: true });
      if (!hit?.face || !hit.localPoint) throw Error("Expected the lettering's CAD face");
      points.push(hit.mesh.localToWorld(hit.localPoint.clone()));
    }
    const forward = stage.camera.getWorldDirection(view.position.clone());
    const samples = [];
    for (const step of [0, 0.14, -0.14]) {
      const position = view.position.clone().addScaledVector(forward, step);
      const target = view.target.clone().addScaledVector(forward, step);
      stage.restoreCameraView({ ...view, position, target });
      const image = new Image();
      image.src = await stage.captureNextFrame();
      await image.decode();
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d");
      ctx.drawImage(image, 0, 0);
      for (const point of points) {
        const ndc = point.clone().project(stage.camera);
        const u = (1 + ndc.x) / 2, v = (1 - ndc.y) / 2;
        const rgb = [...ctx.getImageData(Math.floor(u * image.width), Math.floor(v * image.height), 1, 1).data].slice(0, 3);
        const hit = await stage.pick(box.left + u * box.width, box.top + v * box.height, { exact: true, triangle: true });
        samples.push({ step, rgb, near: stage.camera.near, far: stage.camera.far, part: hit?.mesh.name,
          z: hit?.localPoint?.z });
      }
    }
    return samples;
  });
  assert(samples.every(s => s.near > 1.5 && s.far < 27 && Math.min(...s.rgb) > 165),
    "the close-up depth range should exclude offscreen bounds and remove dark streaks: " + JSON.stringify(samples));
  assert(samples.every(s => s.part === "WJ-AE085-PERSPECTIVE-CAM-DECO1_" && Math.abs(s.z + 12.01) < 0.02),
    "the same lettering surface should remain pickable across the micro-zoom");
  console.log("✓ GT8 200M lettering stays clean in edge mode with compressed view depth and exact picks");
}

// A wall behind the camera puts the eye inside the assembly box. The two
// forward layers must still resolve at the viewport edge and at close range.
async function checkInterior(scale) {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  const obj = "mtllib room.mtl\n" + [0, -0.1, 5000].map((z, i) =>
    `o ${["Front", "Back", "Wall"][i]}\nusemtl ${i ? "red" : "green"}\n` +
    [[-4000,-3000], [4000,-3000], [4000,3000], [-4000,3000]].map(([x,y]) =>
      `v ${x * scale} ${y * scale} ${z * scale}\n`).join("") +
    `f ${1+i*4} ${2+i*4} ${3+i*4} ${4+i*4}\n`).join("");
  const upload = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.locator("#fileInput").setInputFiles([upload("room.obj", obj),
    upload("room.mtl", "newmtl green\nKd 0 1 0\nnewmtl red\nKd 1 0 0\n")]);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.parts.length === 3 && document.querySelector("#progressWrap").hidden);
  const frames = await page.evaluate(async scale => {
    const { stage } = window.__mzViewer;
    stage.setSourceUnit(stage.active.id, "mm");
    stage.setActiveMaterial("original");
    stage.setGridVisible(false);
    stage.setProjection("perspective");
    stage.setStandardView("front", false);
    const view = stage.captureCameraView();
    const rect = stage.renderer.domElement.getBoundingClientRect();
    const results = [];
    for (const distance of [3000 * scale, 0.02 * scale]) {
      view.position.set(0, 0, distance);
      view.target.set(0, 0, distance - 3000 * scale);
      stage.restoreCameraView(view);
      const img = new Image();
      img.src = await stage.captureNextFrame();
      await img.decode();
      const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d");
      ctx.drawImage(img, 0, 0);
      const { camera } = stage;
      for (const u of [0.02, 0.5, 0.98]) {
        const [r, g] = ctx.getImageData(Math.floor(u * img.width), img.height >> 1, 1, 1).data;
        const hit = await stage.pick(rect.left + u * rect.width, rect.top + rect.height / 2, { exact: true, triangle: true });
        results.push({ distance, u, r, g, name: hit?.mesh.name, z: hit?.localPoint?.z, triangle: hit?.triangleIndex,
          inside: stage.active.box.containsPoint(camera.position), reversed: camera.reversedDepth,
          near: camera.near, far: camera.far, eye: camera.position.z });
      }
    }
    return results;
  }, scale);
  for (const f of frames) {
    assert(f.inside && f.reversed && Math.abs(f.eye - f.distance) < scale * 1e-9 &&
      f.near > 0 && f.near < f.distance && f.far > f.distance,
      JSON.stringify(f));
    assert(f.g > f.r + 40 && f.name === "Front" && Number.isInteger(f.triangle) && Math.abs(f.z) < scale * 0.01,
      JSON.stringify(f));
  }
  console.log(`✓ interior depth and exact picks at scale ${scale}`);
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  const obj = "mtllib layers.mtl\n" + [0.01, 0].map((z, i) =>
    `o ${i ? "Back" : "Front"}\nusemtl ${i ? "red" : "green"}\n` +
    [[-40, -80], [40, -80], [40, 80], [-40, 80]].map(([x,y]) => `v ${x} ${y} ${z}\n`).join("") +
    `f ${1+i*4} ${2+i*4} ${3+i*4} ${4+i*4}\n`).join("");
  const upload = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.locator("#fileInput").setInputFiles([upload("layers.obj", obj),
    upload("layers.mtl", "newmtl green\nKd 0 1 0\nnewmtl red\nKd 1 0 0\n")]);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.parts.length === 2 && document.querySelector("#progressWrap").hidden);
  const { results, behind } = await page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    stage.setSourceUnit(stage.active.id, "mm");
    stage.setActiveMaterial("original");
    const results = [];
    for (const projection of ["perspective", "orthographic"]) {
      stage.setProjection(projection);
      stage.setViewDirection([0.24, 0.1, 1], false);
      const camera = stage.camera;
      const target = stage.controls.target;
      const offset = camera.position.clone().sub(target);
      const zoom = camera.zoom;
      for (const scale of [1, 2, 4, 12]) {
        camera.position.copy(target).addScaledVector(offset, scale);
        if (camera.isOrthographicCamera) camera.zoom = zoom / scale;
        camera.updateProjectionMatrix();
        stage.controls.update();
        const img = new Image();
        img.src = await stage.captureNextFrame();
        await img.decode();
        const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d");
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, img.width, img.height).data;
        let wrong = 0, reads = 0;
        for (let x = -24; x <= 24; x += 6) for (let y = -54; y <= 54; y += 6) {
          const ndc = camera.position.clone().set(x, y, 0.01).project(camera);
          const px = Math.floor((ndc.x + 1) * img.width / 2);
          const py = Math.floor((1 - ndc.y) * img.height / 2);
          const i = (py * img.width + px) * 4;
          if (data[i + 1] <= data[i] + 40) wrong++;
          reads++;
        }
        const hit = await stage.pick(img.width / 2, img.height / 2, { exact: true, triangle: true });
        results.push({ projection, scale, wrong, reads, hit: hit?.mesh.name });
      }
    }
    const front = stage.active.parts.findIndex(part => part.mesh.name === "Front");
    stage.setPartVisible(front, false);
    const viewport = stage.renderer.domElement.getBoundingClientRect();
    const behind = await stage.pick(viewport.left + viewport.width / 2, viewport.top + viewport.height / 2);
    return { results, behind: behind?.mesh.name };
  });
  console.table(results);
  assert(results.every(result => result.wrong === 0 && result.hit === "Front"), "all interior samples and GPU picks must identify the front face");
  assert.equal(behind, "Back", "hiding the front layer exposes the rear layer to picking");
  if (option("gt8")) {
    await checkGt8CloseUp(option("gt8"));
    await checkGt8Lettering();
  }
  for (const scale of [1, 0.0001, 1000]) await checkInterior(scale);
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
