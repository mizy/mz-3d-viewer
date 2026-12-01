/** Exercise the same context menu through tree rows and a real WebGPU canvas pick. */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { openTool } from "./viewerUi.mjs";

const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const sample = name => new URL("../samples/" + name, import.meta.url).pathname;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1295, height: 888 }, serviceWorkers: "block", reducedMotion: "reduce" });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
page.on("response", res => { if (res.status() >= 400) errors.push(res.status() + " " + res.url()); });
page.on("requestfailed", req => { if (req.failure()?.errorText !== "net::ERR_ABORTED") errors.push(req.url()); });

async function load(file) {
  const previous = await page.evaluate(() => window.__mzViewer.stage.active?.id);
  await page.locator("#fileInput").setInputFiles(file);
  await page.waitForFunction(id => {
    const m = window.__mzViewer.stage.active;
    return m && m.id !== id && !m.loading && document.querySelector("#progressWrap").hidden;
  }, previous, { timeout: 240000 });
  if (!await page.locator("#entitiesPanel").isVisible()) await openTool(page, "#entitiesBtn");
}

const menu = name => page.getByRole("menuitem", { name, exact: true });
async function command(row, label) {
  await row.click({ button: "right" });
  await menu(label).click();
}

async function flags() {
  return page.evaluate(() => {
    const m = window.__mzViewer.stage.active;
    return m.parts.map(p => m.root.visible && p.mesh.visible);
  });
}

async function checkCanvasSelection() {
  await page.locator("#entitiesClose").click();
  const { parts, blank } = await page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    await stage.setDisplayStyle("edges");
    stage.setPickMode("face");
    await stage.captureNextFrame();
    const canvas = stage.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const parts = new Map();
    let blank;
    for (let row = 1; row < 12 && (parts.size < 2 || !blank); row++) for (let col = 1; col < 12; col++) {
      const x = Math.round(rect.x + col * rect.width / 12);
      const y = Math.round(rect.y + row * rect.height / 12);
      if (document.elementFromPoint(x, y) !== canvas) continue;
      const hit = await stage.pick(x, y);
      if (hit) parts.set(hit.partIndex, { x, y, index: hit.partIndex });
      else blank ??= { x, y };
    }
    return { parts: [...parts.values()], blank };
  });
  assert(parts.length >= 2 && blank, "the assembly provides two visible parts and empty canvas");
  const [selected, pointed] = parts;
  await page.mouse.click(selected.x, selected.y);
  // A nearby CAD edge may win face-mode selection. Use the part that the UI actually selected.
  await page.waitForFunction(() => window.__mzViewer.stage.active.selectedPart !== null);
  const selectedIndex = await page.evaluate(() => window.__mzViewer.stage.active.selectedPart);
  const other = pointed.index === selectedIndex ? selected : pointed;
  assert.notEqual(other.index, selectedIndex);
  await page.mouse.move(other.x, other.y);

  // Hold the right-click result after encoding its pixel copy, then let a face/edge hover read the same target.
  await page.evaluate(() => {
    const stage = window.__mzViewer.stage;
    const renderer = stage.renderer;
    const pick = stage.pick;
    const read = renderer.readRenderTargetPixelsAsync;
    window.menuReadPending = false;
    const gate = new Promise(resolve => { window.releaseMenuRead = resolve; });
    stage.pick = function (x, y, options) {
      if (options && !options.partAtClick) return pick.call(this, x, y, options);
      stage.pick = pick;
      renderer.readRenderTargetPixelsAsync = function (...args) {
        renderer.readRenderTargetPixelsAsync = read;
        window.menuReadPending = true;
        const pixels = read.apply(this, args);
        return gate.then(() => pixels);
      };
      return pick.call(this, x, y, options);
    };
  });
  await page.mouse.click(other.x, other.y, { button: "right" });
  await page.waitForFunction(() => window.menuReadPending, null, { timeout: 5000 });
  await page.evaluate(async ({ x, y }) => {
    const stage = window.__mzViewer.stage;
    // Simulate the final fractional movement of a camera gesture during readback.
    stage.camera.position.x += 0.001;
    await stage.pick(x, y, { inspect: true });
    window.releaseMenuRead();
  }, other);
  await menu("隐藏此部件").waitFor({ timeout: 5000 });
  assert.equal(await menu("隐藏选中").count(), 0);
  await menu("隐藏此部件").click();
  const afterHide = await flags();
  assert.deepEqual(afterHide, afterHide.map((_, index) => index !== other.index), "the pointed part is hidden");

  await page.mouse.click(blank.x, blank.y, { button: "right" });
  await menu("隐藏选中").click();
  assert.equal((await flags())[selectedIndex], false, "right-clicking empty canvas can hide the left-click selection");
  await page.mouse.click(blank.x, blank.y, { button: "right" });
  await menu("只显示选中").click();
  const afterIsolate = await flags();
  assert.deepEqual(afterIsolate, afterIsolate.map((_, index) => index === selectedIndex), "empty canvas can isolate the selection");
  await page.mouse.click(blank.x, blank.y, { button: "right" });
  await menu("显示全部").click();
  assert((await flags()).every(Boolean), "all parts are restored");
  await page.mouse.click(blank.x, blank.y);
  await page.waitForFunction(() => window.__mzViewer.stage.active.selectedPart === null);
  await page.mouse.click(blank.x, blank.y, { button: "right" });
  await menu("显示全部").waitFor();
  assert.equal(await menu("隐藏选中").count(), 0);
  assert.equal(await menu("只显示选中").count(), 0);
  await page.keyboard.press("Escape");
  console.log("✓ face-mode right-click survives a concurrent hover read; empty canvas targets the left-click selection");
}

async function checkTree(file, query, expectedRoot, evidence) {
  await load(file);
  const catalog = await page.evaluate(() => window.__mzViewer.stage.active.data.parts.map(p => p.assemblyPath));
  assert(catalog.every(path => path?.length > 1), "every surface has its source occurrence path");
  const root = page.locator("#entityList > li > .entity-row .entity-branch").first();
  if (expectedRoot) assert.equal(await root.getAttribute("title"), expectedRoot);
  const search = page.locator("#entitySearch");
  const branchesBefore = await page.locator(".entity-branch:visible").allTextContents();
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, "assembly-tree.png") });
  }
  await search.fill(query);
  const leaf = page.locator(".entity-name:visible").filter({ hasText: query }).first();
  const index = Number(await leaf.getAttribute("data-part"));
  const path = catalog[index];
  const members = catalog.flatMap((p, i) => path.slice(0, -1).every((v, n) => p[n]?.id === v.id) ? [i] : []);
  const parent = leaf.locator("xpath=ancestor::ul[1]/parent::li").locator(":scope > .entity-row .entity-branch");
  assert.equal(await parent.locator("span").textContent(), path.at(-2).name);
  assert(members.length > 1 && members.length < catalog.length, "test branch has siblings and descendants");
  assert.equal(await page.locator(".entity-name:visible").filter({ hasText: query }).count(),
    catalog.filter(p => p.at(-1).name.includes(query)).length, "each matching occurrence gets its own row");

  await parent.click({ button: "right" });
  if (evidence) await page.screenshot({ path: join(evidence, "assembly-context-menu.png") });
  await menu("隐藏此装配").click();
  const visible = await flags();
  assert.deepEqual(visible, catalog.map((_, i) => !members.includes(i)), "only the chosen occurrence subtree is hidden");
  await command(leaf, "显示此部件");
  visible[index] = true;
  assert.deepEqual(await flags(), visible, "a single hidden occurrence can be recovered");
  await parent.click({ button: "right" });
  assert(await menu("隐藏此装配").isVisible() && await menu("显示此装配").isVisible(), "mixed branch can show or hide all descendants");
  await page.keyboard.press("Escape");
  assert(await parent.evaluate(button => button === document.activeElement), "dismiss returns focus to its row");
  await command(parent, "显示此装配");
  assert((await flags()).every(Boolean));
  await page.evaluate(() => {
    const stage = window.__mzViewer.stage;
    stage.setVisible(stage.active.id, false);
  });
  await command(leaf, "显示此部件");
  assert.deepEqual(await flags(), catalog.map((_, i) => i === index), "showing one child of a hidden model restores just that child");
  await page.locator("#showPartsBtn").click();
  await search.fill("");
  assert.deepEqual(await page.locator(".entity-branch:visible").allTextContents(), branchesBefore, "search restores expansion");

  const unique = new Set(catalog.map(path => path.map(e => e.id).join("/")));
  console.log("✓", { root: catalog[0][0].name, parts: catalog.length, occurrences: unique.size,
    depth: Math.max(...catalog.map(path => path.length)), searched: query, subtreeParts: members.length });
}

try {
  await page.goto(arg("url") ?? "http://localhost:8899/");
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  await load(sample("stl/cube-10x10.stl"));
  const row = page.locator(".entity-name");
  assert.equal(await page.locator(".entity-branch").count(), 0);
  await command(row, "隐藏此部件");
  assert.deepEqual(await flags(), [false]);
  await command(row, "显示此部件");
  assert.deepEqual(await flags(), [true]);
  await load(sample("step-sample.stp"));
  await page.locator("#entitiesClose").click();
  const hit = await page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    await stage.captureNextFrame();
    const rect = stage.renderer.domElement.getBoundingClientRect();
    for (let row = 2; row <= 10; row++) for (let col = 2; col <= 10; col++) {
      const x = Math.round(rect.x + col * rect.width / 12), y = Math.round(rect.y + row * rect.height / 12);
      const hit = await stage.pick(x, y);
      if (hit && document.elementFromPoint(x, y) === stage.renderer.domElement) {
        stage.setActive(stage.modelList.find(m => m.id !== hit.modelId).id);
        return { x, y, index: hit.partIndex, model: hit.modelId };
      }
    }
  });
  assert(hit, "pickable part in the multi-model scene");
  await page.mouse.click(hit.x, hit.y, { button: "right" });
  await menu("隐藏此部件").click();
  assert.equal(await page.evaluate(() => window.__mzViewer.stage.active.id), hit.model, "right-click targets the hit model");
  assert.equal((await flags())[hit.index], false);
  await page.mouse.click(450, 74, { button: "right" });
  await menu("显示全部").click();
  assert((await flags()).every(Boolean));
  console.log("✓ flat STL hide/show and canvas right-click on a non-active model");

  await page.locator("#brandLink").click();
  await checkTree(sample("step-sample.stp"), "bolt", "as1");
  await checkCanvasSelection();
  if (arg("model")) {
    await page.locator("#brandLink").click();
    await checkTree(arg("model"), arg("part") ?? "MALE_CONTACT_0205_1", undefined, arg("screenshots"));
    await checkCanvasSelection();
  }
  assert.deepEqual(errors, [], "browser and network errors");
} finally {
  await browser.close();
}
