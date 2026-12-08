/** Printability acceptance: real Chrome, real worker, real sample STL files. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";

const url = process.argv.find((arg) => arg.startsWith("--url="))?.slice(6) ?? "http://127.0.0.1:8899/";
const cube = new URL("../samples/stl/cube.stl", import.meta.url).pathname;
const thinBox = new URL("../samples/stl/thin_box.stl", import.meta.url).pathname;
const overhang = new URL("../samples/stl/overhang.stl", import.meta.url).pathname;
const screenshot = new URL("../outputs/screenshots/printability.png", import.meta.url).pathname;
mkdirSync(new URL("../outputs/screenshots/", import.meta.url).pathname, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];

async function load(page, file) {
  await page.click("#brandLink");
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(() =>
    window.__mzViewer.stage.active !== null && document.getElementById("progressWrap").hidden);
  return page.evaluate(() => window.__mzViewer.stage.active.name);
}

async function analyzeThroughHook(page) {
  return page.evaluate(async () => {
    const report = await window.__mzViewer.runPrintability();
    if (report === null) throw new Error("printability worker returned no report");
    return report;
  });
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  page.on("requestfailed", (request) => errors.push(`request failed ${request.url()}`));
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer !== undefined);

  await load(page, cube);
  const cubeReport = await analyzeThroughHook(page);
  const volumeError = Math.abs(cubeReport.volumeMm3 - 8000) / 8000;
  assert(volumeError < 0.05, `cube volume error ${(volumeError * 100).toFixed(3)}% exceeds 5%`);
  assert(cubeReport.grade === "green", `cube grade ${cubeReport.grade}`);
  console.log(`✓ cube: ${cubeReport.volumeMm3.toFixed(2)} mm³, error ${(volumeError * 100).toFixed(3)}%, grade green`);

  await load(page, thinBox);
  const thinReport = await analyzeThroughHook(page);
  const wallIssue = thinReport.issues.find((issue) => issue.code === "wall-thickness");
  assert(wallIssue !== undefined, "thin_box produced no wall-thickness issue");
  assert.equal(wallIssue.severity, "red", `thin_box wall issue is ${wallIssue.severity}, expected red`);
  assert(thinReport.thickness.minThicknessMm !== null, "thin_box thickness is null");
  console.log(`✓ thin_box: min wall ${thinReport.thickness.minThicknessMm.toFixed(2)} mm, red wall-thickness issue`);

  await load(page, overhang);
  await openTool(page, "#printabilityBtn");
  await page.waitForSelector("#printabilityPanel:not([hidden])");
  await page.locator("#printabilityRun").click();
  await page.waitForFunction(() => window.__mzViewer.printability()?.source.name === "overhang.stl", null, { timeout: 30000 });
  const overhangReport = await page.evaluate(() => window.__mzViewer.printability());
  assert(overhangReport !== null, "overhang report missing");
  assert(overhangReport.overhang.overhangRatio > 0, "overhang ratio is zero");
  const recommended = overhangReport.orientation.options.find((option) => option.recommended);
  assert(recommended !== undefined, "no recommended orientation");
  assert.notEqual(recommended.id, "up", `overhang still recommends the default +Z (${recommended.id})`);
  assert(recommended.score < overhangReport.orientation.options[0].score,
    "recommended orientation does not improve the default score");
  assert(await page.locator("#printabilityGrade[data-grade]").count() === 1, "grade badge missing");
  assert(await page.locator("#printabilityOrientations tr").count() === 6, "orientation table is not six rows");
  console.log(`✓ overhang: ratio ${(overhangReport.overhang.overhangRatio * 100).toFixed(2)}%, recommends ${recommended.label} (score ${recommended.score.toFixed(1)} vs ${overhangReport.orientation.options[0].score.toFixed(1)})`);

  await page.screenshot({ path: screenshot });
  console.log(`✓ screenshot ${screenshot}`);

  assert.deepEqual(errors, [], `browser errors: ${errors.join(" | ")}`);
  console.log("✓ printability acceptance passed");
} finally {
  await browser.close();
}
