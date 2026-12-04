/** @entry Verify the projected anchor on every rendered frame of a held mouse gesture. */
import assert from "node:assert/strict";
import { basename } from "node:path";
import { chromium } from "playwright";

const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6) ?? "http://127.0.0.1:8899/";
const model = process.argv.find(arg => arg.startsWith("--model="))?.slice(8) ??
  new URL("../samples/step/cube-10x10.stp", import.meta.url).pathname;
const selectedController = process.argv.find(arg => arg.startsWith("--controller="))?.slice(13);
const controllers = ["orbit", "arcball", "trackball"];
assert(!selectedController || controllers.includes(selectedController), "Use orbit, arcball or trackball");
const readbackDelayMs = 120;
const maxDriftPx = 1;

async function findPressPoint(page, controller, projection) {
  return page.evaluate(async ({ projection, controller }) => {
    const { stage, capture } = window.__mzViewer;
    stage.setController(controller);
    stage.setProjection(projection);
    stage.setStandardView("front", false);
    await capture();
    const bounds = document.getElementById("view").getBoundingClientRect();
    for (const u of [0.46, 0.42, 0.38, 0.54, 0.58, 0.34, 0.62, 0.66]) {
      for (const v of [0.48, 0.41, 0.59, 0.34, 0.66]) {
        const x = Math.round(bounds.left + u * bounds.width);
        const y = Math.round(bounds.top + v * bounds.height);
        const hit = await stage.pick(x, y, { exact: true });
        if (!hit?.localPoint) continue;
        // Leave room for the mouse to move while the surface itself is rotating.
        const neighbours = await Promise.all([
          stage.pick(x + 36, y + 8),
          stage.pick(x - 28, y - 8)
        ]);
        if (neighbours.every(Boolean)) return { x, y, world: hit.mesh.localToWorld(hit.localPoint.clone()).toArray() };
      }
    }
    throw new Error("No off-centre surface for the drag");
  }, { projection, controller });
}

async function startRecording(page, press) {
  return page.evaluate(({ world, readbackDelayMs }) => {
    const { stage } = window.__mzViewer;
    const frames = [];
    const project = coordinates => {
      const { left, top, width, height } = document.getElementById("view").getBoundingClientRect();
      const point = stage.camera.position.clone().fromArray(coordinates).project(stage.camera);
      return [left + (point.x + 1) * width / 2, top + (1 - point.y) * height / 2];
    };
    const state = () => {
      const { camera, controls } = stage;
      return {
        point: project(world),
        quaternion: camera.quaternion.toArray(),
        scale: camera.isOrthographicCamera ? camera.zoom : 1 / camera.position.distanceTo(controls.viewTarget)
      };
    };
    let delayNextExactPick = true;
    const pick = stage.pick;
    stage.pick = async (...args) => {
      const shouldDelay = delayNextExactPick && args[2]?.exact === true;
      if (shouldDelay) delayNextExactPick = false;
      const result = await pick.apply(stage, args);
      if (shouldDelay) await new Promise(resolve => setTimeout(resolve, readbackDelayMs));
      return result;
    };
    const onRender = stage.onRender;
    stage.onRender = () => {
      onRender?.();
      frames.push(state());
    };
    window.navigationProbe = {
      state, project,
      takeFrames: () => frames.splice(0),
      dispose() {
        stage.pick = pick;
        stage.onRender = onRender;
        delete window.navigationProbe;
      }
    };
    return state();
  }, { world: press.world, readbackDelayMs });
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const drift = (frames, anchor) => Math.max(0, ...frames.map(frame => distance(frame.point, anchor)));
const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((sum, x, i) => sum + x * b[i], 0))));

async function dragAndRecord(page, x, y) {
  await page.mouse.move(x, y, { steps: 3 });
  // Observe intermediate rendered frames, including frames drawn while the pick is in flight.
  return page.evaluate(async () => {
    for (let frame = 0; frame < 64; frame++) await new Promise(requestAnimationFrame);
    return window.navigationProbe.takeFrames();
  });
}

async function verifyWheel(page, cursor, delta, press) {
  const anchor = await page.evaluate(async ({ x, y, press }) => {
    const { stage } = window.__mzViewer;
    const hit = await stage.pick(x, y, { exact: true });
    const hasSurface = !!hit?.localPoint;
    const { left, top, width, height } = document.getElementById("view").getBoundingClientRect();
    const reference = stage.camera.position.clone().fromArray(press).project(stage.camera);
    // A rotation can bring the cursor over a gap between parts. The cursor ray must stay fixed there too.
    const world = hasSurface ? hit.mesh.localToWorld(hit.localPoint.clone()).toArray() :
      reference.set(2 * (x - left) / width - 1, 1 - 2 * (y - top) / height, reference.z).unproject(stage.camera).toArray();
    const probe = window.navigationProbe;
    return { world, point: probe.project(world), scale: probe.state().scale, hasSurface };
  }, { ...cursor, press });
  await page.mouse.wheel(0, delta);
  await page.waitForFunction(({ delta, scale }) => {
    const now = window.navigationProbe.state().scale;
    return delta < 0 ? now > scale * 1.01 : now < scale * 0.99;
  }, { delta, scale: anchor.scale }, { timeout: 3000 });
  const point = await page.evaluate(world => window.navigationProbe.project(world), anchor.world);
  return { drift: distance(point, anchor.point), source: anchor.hasSurface ? "surface" : "cursor ray" };
}

async function verifyGesture(page, controller, projection) {
  const press = await findPressPoint(page, controller, projection);
  const wheel = { x: press.x + 18, y: press.y + 6 };
  await page.mouse.move(press.x, press.y);
  const start = await startRecording(page, press);
  await page.mouse.down();
  try {
    const rotated = await dragAndRecord(page, wheel.x, wheel.y);
    assert(rotated.some(frame => angle(start.quaternion, frame.quaternion) > 0.02), "Drag turns the camera");
    const startDrift = drift(rotated, start.point);
    assert(startDrift < maxDriftPx, `${projection}: first drag drifted ${startDrift.toFixed(2)} CSS px`);

    const zoomIn = await verifyWheel(page, wheel, -120, press.world);
    assert(zoomIn.drift < maxDriftPx, `${projection}: held zoom in drifted ${zoomIn.drift.toFixed(2)} CSS px`);

    const zoomed = await page.evaluate(() => {
      window.navigationProbe.takeFrames();
      return window.navigationProbe.state();
    });
    const resumedCursor = { x: wheel.x + 8, y: wheel.y - 18 };
    const resumed = await dragAndRecord(page, resumedCursor.x, resumedCursor.y);
    assert(resumed.some(frame => angle(zoomed.quaternion, frame.quaternion) > 0.02), "Drag continues without another press");
    const resumeDrift = drift(resumed, zoomed.point);
    assert(resumeDrift < maxDriftPx, `${projection}: resumed drag drifted ${resumeDrift.toFixed(2)} CSS px`);
    const zoomOut = await verifyWheel(page, resumedCursor, 120, press.world);
    assert(zoomOut.drift < maxDriftPx, `${projection}: held zoom out drifted ${zoomOut.drift.toFixed(2)} CSS px`);
    console.log(`✓ ${controller} ${projection}: delayed first drag ${startDrift.toFixed(2)} px, held zoom in ${zoomIn.drift.toFixed(2)} px (${zoomIn.source}), resumed drag ${resumeDrift.toFixed(2)} px, held zoom out ${zoomOut.drift.toFixed(2)} px (${zoomOut.source})`);
  } finally {
    await page.mouse.up();
    await page.evaluate(() => window.navigationProbe.dispose());
  }
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
  page.on("requestfailed", request => { if (request.failure()?.errorText !== "net::ERR_ABORTED") errors.push(request.url()); });
  await page.goto(url);
  await page.waitForFunction(() => !!window.__mzViewer);
  await page.locator("#fileInput").setInputFiles(model);
  await page.waitForFunction(name => {
    return window.__mzViewer.stage.active?.name === name && document.getElementById("progressWrap").hidden;
  }, basename(model), { timeout: 120000 });
  for (const controller of selectedController ? [selectedController] : controllers) {
    for (const projection of ["perspective", "orthographic"]) await verifyGesture(page, controller, projection);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
