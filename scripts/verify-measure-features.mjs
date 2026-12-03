/** Exercise desktop CAD measurements in Chrome WebGPU and compare against source dimensions. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { measureCircularEdge } from "../src/interaction/inspection/featureMeasurement.ts";
import { openTool } from "./viewerUi.mjs";

const arg = key => process.argv.find(value => value.startsWith(`--${key}=`))?.slice(key.length + 3);
const url = arg("url") ?? "http://localhost:8899/";
const offline = process.argv.includes("--offline");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1295, height: 888 },
  serviceWorkers: offline ? "allow" : "block", reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
const mode = page.locator("#measureMode");
const readout = page.locator("#measureValue");

function verifyFits() {
  const arc = (major, minor, warp = 0) => {
    const circle = Array.from({ length: 41 }, (_, i) => {
      const t = i / 40 * Math.PI * 1.5;
      const a = major * Math.cos(t) / Math.sqrt(2);
      return [Math.fround(1024 + a), Math.fround(-2048 + minor * Math.sin(t)), Math.fround(37 + a + warp * Math.sin(t * 3))];
    });
    return circle.slice(1).map((point, i) => [circle[i], point]);
  };
  const fit = measureCircularEdge(arc(11, 11));
  assert(fit && Math.abs(fit.radius - 11) < 0.001 && Math.abs(fit.span - Math.PI * 1.5) < 0.0002);
  assert.equal(measureCircularEdge(arc(11, 7)), null, "ellipses are ordinary edges");
  assert.equal(measureCircularEdge(arc(11, 11, 0.2)), null, "a nonplanar edge is rejected");
}

async function load(file) {
  if (await page.evaluate(() => !!window.__mzViewer.stage.active)) await page.locator("#brandLink").click();
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.edges && !window.__mzViewer.stage.active.loading &&
    document.querySelector("#progressWrap").hidden, null, { timeout: 180_000 });
}

async function view(direction) {
  await page.evaluate(async direction => {
    const s = window.__mzViewer.stage;
    s.setStandardView(direction, false);
    await s.captureNextFrame();
  }, direction);
}

async function projectFace(axis, direction, u, v) {
  return page.evaluate(([axis, direction, u, v]) => {
    const s = window.__mzViewer.stage, box = s.active.box;
    const point = box.getCenter(s.camera.position.clone());
    const dimensions = axis === "z" ? ["x", "y"] : ["z", "y"];
    point[axis] = (direction === 1 ? box.max : box.min)[axis];
    point[dimensions[0]] = box.min[dimensions[0]] + (box.max[dimensions[0]] - box.min[dimensions[0]]) * u;
    point[dimensions[1]] = box.min[dimensions[1]] + (box.max[dimensions[1]] - box.min[dimensions[1]]) * v;
    const clip = point.project(s.camera);
    const rect = s.renderer.domElement.getBoundingClientRect();
    return [rect.left + (1 + clip.x) * rect.width / 2, rect.top + (1 - clip.y) * rect.height / 2];
  }, [axis, direction, u, v]);
}

async function expectReadout(pattern) {
  await page.waitForFunction(pattern => new RegExp(pattern).test(document.querySelector("#measureValue").textContent), pattern.source);
  return readout.textContent();
}

async function verifyCube() {
  await load(new URL("../samples/step/cube-10x10.stp", import.meta.url).pathname);
  await view("front");
  await openTool(page, "#measureBtn");
  await page.mouse.click(...await projectFace("z", 1, 0.01, 0.01));
  await page.mouse.click(...await projectFace("z", 1, 0.99, 0.01));
  await expectReadout(/^10 mm$/);
  assert.match(await page.locator("#measureDetails").textContent(), /ΔX 10 mm · ΔY 0 mm · ΔZ 0 mm/);
  await mode.selectOption("edge");
  await page.mouse.click(...await projectFace("z", 1, 0, 0.5));
  await expectReadout(/^边长 10 mm$/);
  await mode.selectOption("planes");
  await page.mouse.click(...await projectFace("z", 1, 0.5, 0.5));
  await page.getByText("选择第二个平面", { exact: true }).waitFor();
  await view("back");
  await page.mouse.click(...await projectFace("z", -1, 0.5, 0.5));
  await expectReadout(/^法向距 10 mm$/);
  await page.locator("#measureReset").click();
  await view("front");
  await page.mouse.click(...await projectFace("z", 1, 0.5, 0.5));
  await page.getByText("选择第二个平面", { exact: true }).waitFor();
  await view("right");
  await page.mouse.click(...await projectFace("x", 1, 0.5, 0.5));
  await expectReadout(/^平面夹角 90°$/);
  console.log("✓ real 10 mm STEP shoulder, ΔXYZ, exact planar spacing and perpendicular faces");
}

async function curvedCandidates(cameraTrim) {
  return page.evaluate(async cameraTrim => {
    const s = window.__mzViewer.stage, canvas = s.renderer.domElement;
    const rect = canvas.getBoundingClientRect(), unique = new Set(), results = [];
    const owners = new Map(s.active.parts.map(({ mesh }) => [mesh.matrixWorld, mesh.name]));
    const lines = s.active.edges.children;
    const focus = cameraTrim ? lines.filter(line => /CAM.*(?:LENS|DECO)/i.test(owners.get(line.matrixWorld))) : lines;
    for (const line of focus.length ? focus : lines) {
      const a = line.geometry.getAttribute("instanceStart"), b = line.geometry.getAttribute("instanceEnd");
      const point = s.camera.position.clone(), stride = Math.max(1, Math.floor(a.count / 38));
      for (let i = 0; i < a.count; i += stride) {
        point.set((a.getX(i) + b.getX(i)) / 2, (a.getY(i) + b.getY(i)) / 2, (a.getZ(i) + b.getZ(i)) / 2)
          .applyMatrix4(line.matrixWorld).project(s.camera);
        const x = rect.left + (point.x + 1) * rect.width / 2, y = rect.top + (1 - point.y) * rect.height / 2;
        if (document.elementFromPoint(x, y) !== canvas) continue;
        const hit = await s.pick(x, y, { includeEdges: true });
        if (!hit?.edge || hit.edge.count < 4) continue;
        const key = hit.partIndex + "/" + hit.edge.start;
        if (unique.has(key)) continue;
        unique.add(key);
        const segmentStart = hit.edge.line.geometry.getAttribute("instanceStart");
        const segmentEnd = hit.edge.line.geometry.getAttribute("instanceEnd");
        const segments = Array.from({ length: hit.edge.count }, (_, index) => [segmentStart, segmentEnd].map(attribute =>
          point.fromBufferAttribute(attribute, hit.edge.start + index).applyMatrix4(hit.edge.line.matrixWorld).toArray()));
        results.push({ cursor: [x, y], segments });
        if (results.length === 24) return results;
      }
    }
    return results;
  }, cameraTrim);
}

async function verifyCurve(file, exactDiameter, native) {
  await load(file);
  await view(native ? "back" : "iso");
  await page.evaluate(() => window.__mzViewer.stage.setPickMode("body"));
  const candidates = (await curvedCandidates(!!native)).filter(candidate => measureCircularEdge(candidate.segments));
  assert(candidates.length > 0, "the real model provides visible multi-segment CAD edges");
  if (native) await page.evaluate(() => {
    const s = window.__mzViewer.stage, pick = s.pick;
    s.pick = async function (x, y, options) {
      const hit = await pick.call(this, x, y, options);
      if (!options?.includeEdges || !options.exact || !hit?.edge) return hit;
      const { line, start, count } = hit.edge;
      const a = line.geometry.getAttribute("instanceStart"), b = line.geometry.getAttribute("instanceEnd");
      const point = this.camera.position.clone();
      window.measurementReference = {
        part: hit.mesh.name,
        segments: Array.from({ length: count }, (_, index) => [a, b].map(attribute =>
          point.fromBufferAttribute(attribute, start + index).applyMatrix4(line.matrixWorld).toArray()))
      };
      return hit;
    };
  });
  await openTool(page, "#measureBtn");
  await mode.selectOption("edge");
  for (const candidate of candidates) {
    await page.mouse.click(...candidate.cursor);
    await page.waitForFunction(() => document.querySelector("#measureValue").textContent ||
      document.querySelector("#measurePrompt").textContent === "请选择可见的 CAD 边线");
    const label = await readout.textContent();
    if (label.startsWith("⌀")) {
      const diameter = Number(label.split(" ")[1]);
      if (exactDiameter) {
        const source = [0.532145256772786, 0.450944881889764, 0.216535433070866];
        assert(source.some(inches => Math.abs(diameter - inches * 25.4 * 2) < 0.001),
          "diameter agrees with a CIRCLE in the authored inch STEP fixture");
      }
      if (native) {
        const { part, segments } = await page.evaluate(() => window.measurementReference);
        const fitted = measureCircularEdge(segments);
        assert(fitted, "the source edge is suitable for independent comparison");
        const distances = native.circles.map(([radius, center]) => ({
          diameterErrorMm: Math.abs(fitted.radius - radius) * 2,
          centerErrorMm: Math.hypot(...center.map((value, i) => value - fitted.center[i]))
        }));
        const matching = distances.find(error => error.diameterErrorMm < 0.001 && error.centerErrorMm < 0.001);
        assert(matching, "the picked GT8 edge agrees with its native analytic center and diameter");
        console.log("Native reference", JSON.stringify({ part, freecad: native.freecad, ...matching }));
      }
      assert.match(await page.locator("#measureDetails").textContent(), /R .* mm · [弧周]长 .* · 网格拟合/);
      assert(await page.locator("#measureOverlay").isVisible());
      if (arg("screenshot")) await page.screenshot({ path: arg("screenshot") });
      console.log(`✓ CAD circular edge under body pick mode · ${label}`);
      return;
    }
    if (label) await page.locator("#measureReset").click();
  }
  assert.fail("no circular measurement found on the CAD edges");
}

async function rejectCurvedFace() {
  const point = await page.evaluate(async () => {
    const s = window.__mzViewer.stage, canvas = s.renderer.domElement, rect = canvas.getBoundingClientRect();
    for (let row = 3; row < 10; row++) for (let column = 3; column < 10; column++) {
      const x = rect.left + rect.width * column / 12, y = rect.top + rect.height * row / 12;
      if (document.elementFromPoint(x, y) !== canvas) continue;
      const hit = await s.pick(x, y, { exact: true, triangle: true });
      if (!hit?.face) continue;
      const { geometry } = hit.mesh;
      const normal = geometry.getAttribute("normal");
      const first = hit.localPoint.clone().fromBufferAttribute(normal, geometry.index?.getX(hit.face.start) ?? hit.face.start).normalize();
      const sample = first.clone();
      for (let i = hit.face.start + 1; i < hit.face.start + hit.face.count; i++) {
        sample.fromBufferAttribute(normal, geometry.index?.getX(i) ?? i).normalize();
        if (Math.abs(sample.dot(first)) < .95) return [x, y];
      }
    }
    return null;
  });
  assert(point, "the conical STEP supplies a curved visible face");
  await mode.selectOption("planes");
  await page.mouse.click(...point);
  await page.getByText("请选择平面 CAD 面", { exact: true }).waitFor();
  assert.equal(await readout.textContent(), "");
  console.log("✓ a curved STEP face cannot be measured as a plane");
}

try {
  verifyFits();
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  if (offline) {
    await page.waitForFunction(() => navigator.serviceWorker.controller && document.querySelector("#cadEngineState").classList.contains("ok"),
      null, { timeout: 90_000 });
    const connection = await context.newCDPSession(page);
    await connection.send("Network.clearBrowserCache");
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  }
  await verifyCube();
  await verifyCurve(new URL("../samples/step/conical-surface.step", import.meta.url).pathname, true);
  await rejectCurvedFace();
  const native = arg("native-reference");
  const model = arg("model");
  if (model) {
    const reference = native && JSON.parse(await readFile(native, "utf8"));
    if (reference) assert.equal(createHash("sha256").update(await readFile(model)).digest("hex"),
      reference.source_sha256, "the native reference belongs to the same source model");
    await verifyCurve(model, false, reference);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
