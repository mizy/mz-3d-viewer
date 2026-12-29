/** Browser acceptance for scalar colors, point interpolation, cell probes and offline imports. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6) ?? "http://localhost:8899/";
const webmcp = process.argv.includes("--webmcp");
const fallback = process.argv.includes("--fallback");
const browser = await chromium.launch({ channel: "chrome", headless: true,
  args: [...chromeGpuArgs, ...(webmcp ? ["--enable-blink-features=WebMCP"] : [])] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });

await page.addInitScript(fallback => {
  const proto = CanvasRenderingContext2D.prototype;
  const native = proto.drawElementImage;
  if (fallback) {
    Object.defineProperty(proto, "drawElementImage", { value: undefined, configurable: true });
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = function(options) {
      if (options?.requiredFeatures?.includes("primitive-index")) return Promise.reject(Error("optional feature unavailable"));
      return request.call(this, options);
    };
  } else if (native) {
    proto.drawElementImage = function(...args) {
      const result = native.apply(this, args);
      window.paintedCaption = this.getImageData(1, 1, 1, 1).data[3] > 0;
      return result;
    };
  }
}, fallback);

async function capturedCaption() {
  return page.evaluate(async () => {
    const viewer = window.__mzViewer;
    const frame = new Image();
    frame.src = await viewer.capture();
    await frame.decode();
    const c = new OffscreenCanvas(frame.width, frame.height).getContext("2d");
    c.drawImage(frame, 0, 0);
    const scale = frame.width / viewer.stage.renderer.domElement.clientWidth;
    const box = c.getImageData(Math.round(12 * scale), Math.round(frame.height - 92 * scale),
      Math.round(220 * scale), Math.round(80 * scale));
    return { corner: [...box.data.slice(4 * (2 + 2 * box.width), 4 * (3 + 2 * box.width))],
      hash: Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", box.data))).join(","),
      width: frame.width, painted: window.paintedCaption, html: typeof CanvasRenderingContext2D.prototype.drawElementImage === "function" };
  });
}

async function open(xml, name) {
  await page.locator("#fileInput").setInputFiles({ name, mimeType: "application/xml", buffer: Buffer.from(xml) });
  await page.waitForFunction(name => window.__mzViewer.stage.active?.name === name || document.querySelector("#toast.error:not([hidden])"), name);
}

async function front() {
  await page.locator("#navCube").press("1");
  await page.evaluate(() => window.__mzViewer.stage.captureNextFrame());
}

async function probe(x, y, expected, expectedColor) {
  const result = await page.evaluate(async ([x, y]) => {
    const stage = window.__mzViewer.stage;
    const image = new Image();
    image.src = await stage.captureNextFrame();
    await image.decode();
    const scratch = new OffscreenCanvas(image.width, image.height);
    const ctx = scratch.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const point = stage.camera.position.clone().set(x, y, 0).project(stage.camera);
    const canvas = document.getElementById("view").getBoundingClientRect();
    const u = (point.x + 1) / 2, v = (1 - point.y) / 2;
    return { x: canvas.x + u * canvas.width, y: canvas.y + v * canvas.height,
      rgb: Array.from(ctx.getImageData(Math.floor(u * image.width), Math.floor(v * image.height), 1, 1).data).slice(0, 3) };
  }, [x, y]);
  await page.mouse.click(result.x, result.y);
  await page.waitForFunction(expected => {
    const text = document.querySelector("#pressureValue").textContent;
    return text.endsWith(" Pa") && Math.abs(Number.parseFloat(text.replaceAll(",", "")) - expected) < 0.7;
  }, expected, { timeout: 5000 });
  if (expectedColor) assert(result.rgb.every((v, i) => Math.abs(v - expectedColor[i]) <= 5),
    `pressure pixel ${result.rgb} expected ${expectedColor}`);
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  if (process.argv.includes("--offline")) {
    await page.waitForFunction(() => navigator.serviceWorker.controller && window.__mzViewer.cadEngine().status === "ready");
    await (await page.context().newCDPSession(page)).send("Network.clearBrowserCache");
    await page.context().setOffline(true);
    await page.reload();
  }
  await page.locator("#pressureDemoBtn").click();
  await page.waitForFunction(() => !document.querySelector("#pressureLegend").hidden);
  await front();
  await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    const renderer = stage.renderer;
    const { toneMapping, render } = renderer;
    const failure = Error("Simulated display failure");
    let scientific = false;
    renderer.render = () => {
      scientific = renderer.toneMapping !== toneMapping;
      throw failure;
    };
    try { stage.drawFrame(false, renderer.getPixelRatio()); }
    catch (error) { if (error !== failure) throw error; }
    finally { renderer.render = render; }
    if (!scientific || renderer.toneMapping !== toneMapping) throw Error("Scientific tone mapping leaked");
  });
  assert.equal(await page.locator("#pressureLow").textContent(), "0");
  assert.equal(await page.locator("#pressureHigh").textContent(), "200");
  await probe(-4, 1, 85);
  await probe(4, -1, 115);
  const firstCaption = await capturedCaption();
  assert(firstCaption.width === 2560 && firstCaption.corner[3] === 255 && firstCaption.corner[0] === 24,
    "DPR 2 screenshot includes the pressure caption at the expected position");
  if (firstCaption.html) assert(firstCaption.painted, "HTML-in-Canvas produced visible pixels");
  await probe(0, 0, 100, [244, 243, 232]);
  assert.notEqual((await capturedCaption()).hash, firstCaption.hash, "new probe changes the exported readout");
  await openTool(page, "#sidebarToggle");
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#shotBtn").click()]);
  await page.locator("#sidebarClose").click();
  assert.match(download.suggestedFilename(), /压力板.*png$/);
  console.log("✓ full-resolution PNG contains range, unit and the updated pressure reading");
  if (fallback) assert.equal(await page.evaluate(() => window.__mzViewer.stage.picker.scene.nativeTriangles), false);
  if (webmcp) {
    const data = await page.evaluate(async () => {
      const api = document.modelContext;
      const tools = await api.getTools();
      const info = tools.find(t => t.name === "mz_model_info"), probe = tools.find(t => t.name === "mz_probe_pressure");
      const model = JSON.parse(await api.executeTool(info, {}));
      const value = JSON.parse(await api.executeTool(probe, { modelId: model.id, part: 0, triangle: 0, point: [0, 0, 0] }));
      return { model, value };
    });
    assert.deepEqual(data.model.pressure, { range: [0, 200], unit: "Pa", association: "point" });
    assert.deepEqual(data.value, { value: 100, unit: "Pa", association: "point" });
    console.log("✓ native WebMCP discovery and execution return the pressure range and 100 Pa");
  }
  console.log("✓ nodal gradient uses the legend midpoint and probes interpolated 85, 115 and 100 Pa");
  const sample = await readFile(new URL("../samples/pressure/plate.vtp", import.meta.url), "utf8");
  const cells = sample.replaceAll("PointData", "CellData").replace("0 100 200 100", "-20 80");
  await open(cells, "cell.vtp");
  await front();
  await probe(5, -5, -20, [40, 84, 167]);
  await probe(-5, 5, 80, [188, 48, 45]);
  await page.evaluate(() => {
    const stage = window.__mzViewer.stage;
    stage.active.parts[0].mesh.geometry.setDrawRange(3, 3);
    stage.setPartVisible(0, true);
  });
  await probe(-5, 5, 80, [188, 48, 45]);
  const hitTriangle = await page.evaluate(async () => {
    const stage = window.__mzViewer.stage, rect = stage.renderer.domElement.getBoundingClientRect();
    const p = stage.camera.position.clone().set(-5, 5, 0).project(stage.camera);
    const hit = await stage.pick(rect.x + (p.x + 1) * rect.width / 2, rect.y + (1 - p.y) * rect.height / 2, { triangle: true });
    return hit?.triangleIndex;
  });
  assert.equal(hitTriangle, 1, "partial draw range returns the source triangle number");
  console.log("✓ indexed cell pressures and original triangle IDs through a partial draw range");
  await open(cells.replace("-20 80", "42 42"), "constant.vtp");
  await front();
  await probe(4, -3, 42, [244, 243, 232]);
  assert(await page.locator("#pressureRamp").isHidden());
  const piece = cells.match(/<Piece\b[\s\S]*?<\/Piece>/)[0];
  const second = piece.replace("-20 80", "200 300").replace("-10 -10 0  10 -10 0  10 10 0  -10 10 0",
    "20 -10 0  40 -10 0  40 10 0  20 10 0");
  await open(cells.replace("</PolyData>", `${second}</PolyData>`), "two-pieces.vtp");
  await front();
  assert.equal(await page.locator("#pressureLow").textContent(), "-20");
  assert.equal(await page.locator("#pressureHigh").textContent(), "300");
  await probe(25, 5, 300, [188, 48, 45]);
  console.log("✓ multiple pieces share a scale and resolve piece-local cell IDs");
  const id = await page.evaluate(() => window.__mzViewer.stage.active.id);
  await open(cells.replace("0 1 2 0 2 3", "0 8 2 0 2 3"), "bad.vtp");
  assert.match(await page.locator("#toast").innerText(), /不存在的节点/);
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.active.id), id);
  await page.locator("#brandLink").click();
  assert(await page.locator("#pressureLegend").isHidden());
  assert.deepEqual(errors, []);
  console.log("✓ constant field, invalid connectivity rollback, clear scene, clean console and network");
} finally { await browser.close(); }
