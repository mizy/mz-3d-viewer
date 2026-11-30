/** Browser acceptance for scalar colors, point interpolation, cell probes and offline imports. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6) ?? "http://localhost:8899/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });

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
  assert.equal(await page.locator("#pressureLow").textContent(), "0");
  assert.equal(await page.locator("#pressureHigh").textContent(), "200");
  await probe(-4, 1, 85);
  await probe(4, -1, 115);
  await probe(0, 0, 100, [244, 243, 232]);
  console.log("✓ nodal gradient uses the legend midpoint and probes interpolated 85, 115 and 100 Pa");
  const sample = await readFile(new URL("../samples/pressure/plate.vtp", import.meta.url), "utf8");
  const cells = sample.replaceAll("PointData", "CellData").replace("0 100 200 100", "-20 80");
  await open(cells, "cell.vtp");
  await front();
  await probe(5, -5, -20, [40, 84, 167]);
  await probe(-5, 5, 80, [188, 48, 45]);
  console.log("✓ indexed source cells keep independent constant values and endpoint colors");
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
