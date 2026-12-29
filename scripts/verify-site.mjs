/**
 * Acceptance run for the built site. Every check prints ✓/✗ and the process exits non-zero
 * if any check fails, so "it works" is a claim backed by this output.
 *
 * Usage:
 *   node scripts/verify-site.mjs                 # headed real Chrome (WebGPU available)
 *   node scripts/verify-site.mjs --headless      # headless Chrome
 *   node scripts/verify-site.mjs --base=/        # serve at the site root instead of a subdir
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { chooseDisplayMode, openTool } from "./viewerUi.mjs";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const samples = path.join(root, "samples");
const args = process.argv.slice(2);
const headless = args.includes("--headless");
const baseArg = args.find((arg) => arg.startsWith("--base="));
const urlArg = args.find((arg) => arg.startsWith("--url="));
const port = 8898;
/** --url=… runs the very same suite against a live deployment (e.g. GitHub Pages). */
const remoteUrl = urlArg === undefined ? null : urlArg.slice("--url=".length);
const base = remoteUrl === null
  ? (baseArg === undefined ? "/mz-3d-viewer/" : baseArg.slice("--base=".length))
  : new URL(remoteUrl).pathname;
const siteUrl = remoteUrl === null ? `http://127.0.0.1:${port}${base}` : remoteUrl;

/** Remote runs pull ~8MB of wasm over whatever link the machine has; give them room. */
const timeoutScale = remoteUrl === null ? 1 : 4;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "✓" : "✗"} ${name}${detail === "" ? "" : ` — ${detail}`}`);
}

async function waitForServer() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(siteUrl);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`本地服务器未启动：${siteUrl}`);
}

const server = remoteUrl === null
  ? spawn(process.execPath, [path.join(root, "scripts", "serve-dist.mjs"), base, String(port)], { stdio: "ignore" })
  : null;
if (server !== null) {
  await waitForServer();
}
console.log(`目标：${siteUrl}（${remoteUrl === null ? "本地 dist" : "线上部署"}，${headless ? "headless" : "有头"} Chrome）`);

const browser = await chromium.launch({ channel: "chrome", headless, args: chromeGpuArgs });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const consoleErrors = [];
const pageErrors = [];
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
page.on("pageerror", (error) => pageErrors.push(error.message));

const tempDir = await mkdtemp(path.join(tmpdir(), "mz-3d-verify-"));
const junkFile = path.join(tempDir, "not-a-model.txt");
await writeFile(junkFile, "这不是模型文件\n");

const sample = {
  stl: path.join(samples, "stl", "rack.stl"),
  stlCube: path.join(samples, "stl", "cube-10x10.stl"),
  obj: [path.join(samples, "obj", "cube.obj"), path.join(samples, "obj", "cube.mtl"), path.join(samples, "obj", "cube-texture.png")],
  glb: path.join(samples, "gltf", "Duck.glb"),
  mf: path.join(samples, "3mf", "cube-10x10.3mf"),
  mfInch: path.join(samples, "3mf", "inches.3mf"),
  step: path.join(samples, "step", "conical-surface.step"),
  iges: path.join(samples, "iges", "cube-10x10.igs"),
  brep: path.join(samples, "brep", "as1_pe_203.brep")
};

async function boot(url = siteUrl, timeout = 30000) {
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => window.__mzViewer !== undefined, null, { timeout });
  await page.waitForTimeout(400);
}

const GRID_WIDTH = 192;
const GRID_HEIGHT = 128;

/**
 * Downsampled luminance signature of the next rendered frame.
 *
 * Comparing against a fixed background colour does not work: tone mapping shifts
 * `scene.background` away from its hex value. Every "is it visible" question is therefore
 * answered by diffing against a real baseline frame captured with the models hidden.
 */
async function signature() {
  return page.evaluate(async ({ gridWidth, gridHeight }) => {
    const dataUrl = await window.__mzViewer.capture();
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("PNG 解码失败"));
      image.src = dataUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);

    const sums = new Float64Array(gridWidth * gridHeight);
    const counts = new Float64Array(gridWidth * gridHeight);
    let blueBias = 0;
    for (let y = 0; y < canvas.height; y++) {
      const cellY = Math.min(gridHeight - 1, Math.floor((y * gridHeight) / canvas.height));
      for (let x = 0; x < canvas.width; x++) {
        const index = (y * canvas.width + x) * 4;
        const luminance = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
        blueBias += data[index + 2] - data[index];
        const cell = cellY * gridWidth + Math.min(gridWidth - 1, Math.floor((x * gridWidth) / canvas.width));
        sums[cell] += luminance;
        counts[cell] += 1;
      }
    }
    const cells = new Array(gridWidth * gridHeight);
    for (let i = 0; i < cells.length; i++) {
      cells[i] = counts[i] === 0 ? 0 : Math.round(sums[i] / counts[i]);
    }
    return { cells, width: canvas.width, height: canvas.height, dataUrlLength: dataUrl.length, blueBias: blueBias / (canvas.width * canvas.height) };
  }, { gridWidth: GRID_WIDTH, gridHeight: GRID_HEIGHT });
}

function diffRatio(a, b, threshold = 6) {
  let differing = 0;
  for (let i = 0; i < a.cells.length; i++) {
    if (Math.abs(a.cells[i] - b.cells[i]) > threshold) differing += 1;
  }
  return differing / a.cells.length;
}

function meanLuminance(frame) {
  let sum = 0;
  for (const value of frame.cells) sum += value;
  return sum / frame.cells.length;
}

function stdLuminance(frame) {
  const mean = meanLuminance(frame);
  let sumSquares = 0;
  for (const value of frame.cells) sumSquares += (value - mean) ** 2;
  return Math.sqrt(sumSquares / frame.cells.length);
}

/**
 * Screen-space bounding box of the pixels that differ from the baseline, as a fraction of
 * the frame. Extent is the right measure for "is it framed well": a hollow part like a comb
 * rack covers few pixels even when it fills the viewport.
 */
function diffBox(a, b, threshold = 6) {
  let minX = GRID_WIDTH;
  let maxX = -1;
  let minY = GRID_HEIGHT;
  let maxY = -1;
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      const index = y * GRID_WIDTH + x;
      if (Math.abs(a.cells[index] - b.cells[index]) <= threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) {
    return { widthRatio: 0, heightRatio: 0 };
  }
  return {
    widthRatio: (maxX - minX + 1) / GRID_WIDTH,
    heightRatio: (maxY - minY + 1) / GRID_HEIGHT
  };
}

/** Frame with every model hidden — the baseline for "is anything of the model on screen". */
async function baselineFrame() {
  await setAllVisible(false);
  const frame = await signature();
  await setAllVisible(true);
  return frame;
}

async function setAllVisible(visible) {
  await page.evaluate((nextVisible) => {
    for (const model of window.__mzViewer.stage.modelList) {
      window.__mzViewer.stage.setVisible(model.id, nextVisible);
    }
  }, visible);
  await page.waitForTimeout(250);
}

async function loadSample(files) {
  await page.setInputFiles("#fileInput", files);
  await page.waitForFunction(() => document.getElementById("progressWrap").hidden === true, null, { timeout: 90000 * timeoutScale });
  await page.waitForTimeout(500);
  return page.evaluate(() => window.__mzViewer.summary());
}

async function chooseMaterial(preset) {
  await openTool(page, "#materialBtn");
  await page.click(`[data-material="${preset}"]`);
  await page.keyboard.press("Escape");
}

// ---------------------------------------------------------------- 1. boot

if (remoteUrl === null) {
  // Seed another application's caches before this worker's first activation.
  await page.addInitScript((base) => {
    if (sessionStorage.getItem("cache-isolation-seeded")) return;
    sessionStorage.setItem("cache-isolation-seeded", "1");
    const seeded = Promise.all([
      caches.open("unrelated-app"),
      caches.open("shell-%2Fother-app%2F-current"),
      caches.open(`shell-${encodeURIComponent(base)}-obsolete`)
    ]);
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = (...args) => seeded.then(() => register(...args));
  }, base);
}
await boot();
check("启动：WebGPU 后端", (await page.textContent("#backendBadge")) === "WebGPU", await page.textContent("#backendBadge"));
check("启动：GPU 适配器可用", (await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))) === true);
const buildStamp = (await page.textContent("#buildStamp")).trim();
const metaBuild = await page.getAttribute('meta[name="x-build"]', "content");
// Local runs also pin the stamp to the freshly built dist/index.html; remote runs can only
// compare what the page itself reports.
const distHtml = remoteUrl === null ? await readFile(path.join(root, "dist", "index.html"), "utf8") : "";
const htmlBuild = remoteUrl === null ? (/<meta name="x-build" content="([^"]+)" \/>/.exec(distHtml)?.[1] ?? "") : metaBuild;
check("启动：build 号一致", buildStamp === `build ${metaBuild}` && metaBuild === htmlBuild, `${buildStamp} / meta ${metaBuild} / dist ${htmlBuild}`);
check("启动：无控制台错误", consoleErrors.length === 0 && pageErrors.length === 0, [...consoleErrors, ...pageErrors].slice(0, 3).join(" | "));

// ---------------------------------------------------------------- 2. every file format

const stlSummary = await loadSample([sample.stl]);
const stlFrame = await signature();
const emptyFrame = await baselineFrame();
const emptyDiff = diffRatio(stlFrame, emptyFrame);
const stlBox = diffBox(stlFrame, emptyFrame);
check("STL 加载并渲染（缩小后可复现）", stlSummary.models.length === 1 && stlSummary.models[0].triangles === 3012 && emptyDiff > 0.05 && (stlBox.widthRatio > 0.4 || stlBox.heightRatio > 0.35),
  `tri=${stlSummary.models[0]?.triangles} 模型屏幕跨度 ${(stlBox.widthRatio * 100).toFixed(0)}% × ${(stlBox.heightRatio * 100).toFixed(0)}%`);
check("截图返回 PNG", stlFrame.dataUrlLength > 20000 && stlFrame.width > 100, `${stlFrame.width}x${stlFrame.height} ${(stlFrame.dataUrlLength / 1024).toFixed(0)}KB`);

await boot();
const objSummary = await loadSample(sample.obj);
const objToast = (await page.textContent("#toast")) ?? "";
check("OBJ + MTL + 贴图加载", objSummary.models.length === 1 && objSummary.models[0].format === "obj" && objSummary.models[0].triangles === 12 && !objToast.includes("没有找到同名 .mtl"),
  `tri=${objSummary.models[0]?.triangles} toast=${objToast.slice(0, 40)}`);

await boot();
const glbSummary = await loadSample([sample.glb]);
await chooseMaterial("original");
const glbFrame = await signature();
const glbDiff = diffRatio(glbFrame, await baselineFrame());
check("glTF/GLB 加载并渲染（含贴图）", glbSummary.models[0]?.triangles > 1000 && glbDiff > 0.02 && stdLuminance(glbFrame) > 5,
  `tri=${glbSummary.models[0]?.triangles} 模型占画面 ${(glbDiff * 100).toFixed(1)}%`);

await boot();
const stepSummary = await loadSample([sample.step]);
const stepFrame = await signature();
const stepDiff = diffRatio(stepFrame, await baselineFrame());
check("STEP 加载并渲染（Prism wasm）", stepSummary.models[0]?.format === "step" && stepSummary.models[0]?.triangles > 100 && stepDiff > 0.02,
  `tri=${stepSummary.models[0]?.triangles} 模型占画面 ${(stepDiff * 100).toFixed(1)}%`);

await openTool(page, "#materialBtn");
check("STEP 打开即显示源颜色", await page.getAttribute('[data-material="original"]', "aria-pressed") === "true" &&
  await page.evaluate(() => window.__mzViewer.stage.active.appearance.surfaces.every(({ mesh }) =>
    mesh.material.color.getHexString() === "a0a0a0")));
await page.click('[data-material="blue"]');
check("一键切换哑光蓝预设", (await signature()).blueBias > stepFrame.blueBias + 2);
await page.keyboard.press("ControlOrMeta+z");
check("撤销材质并同步面板", await page.getAttribute('[data-material="original"]', "aria-pressed") === "true");
await page.keyboard.press("ControlOrMeta+Shift+z");
check("重做材质并同步面板", await page.getAttribute('[data-material="blue"]', "aria-pressed") === "true");
const materialDetails = page.locator("#entityMaterialDetails");
check("选中部件的 PBR 详情默认折叠", await materialDetails.count() === 1 &&
  await materialDetails.getAttribute("open") === null);
await page.keyboard.press("Escape");
await openTool(page, "#entitiesBtn");
await page.locator(".entity-name").first().click();
check("选中部件后显示只读 PBR 详情", await materialDetails.isVisible() &&
  await materialDetails.locator("dt").allTextContents().then(labels =>
    ["材质类型", "基础色", "金属度", "粗糙度"].every(label => labels.includes(label))) &&
  (await materialDetails.locator("dd").nth(1).textContent()) === "#a0a0a0");
await materialDetails.locator("summary").click();
check("PBR 详情可以展开读取原始参数", await materialDetails.getAttribute("open") !== null &&
  await materialDetails.locator("dt").filter({ hasText: "粗糙度" }).count() === 1);
await openTool(page, "#materialBtn");
await page.click('[data-material="blue"]');
check("材质预设下 PBR 详情注明读取原始参数",
  (await page.locator("#entityMaterialNote").textContent()).includes("原始 PBR 参数") &&
  (await page.locator("#entityMaterialNote").textContent()).includes("实际显示以 WebGPU 渲染为准"));
await page.click('[data-material="original"]');
await page.keyboard.press("Escape");
check("切回源颜色后 STEP 画面一致", diffRatio(await signature(), stepFrame) < 0.01);

await boot();
const mfSummary = await loadSample([sample.mf]);
const mfFrame = await signature();
const mfDiff = diffRatio(mfFrame, await baselineFrame());
check("3MF 加载并渲染（ZIP 包）", mfSummary.models[0]?.format === "3mf" && mfSummary.models[0]?.triangles === 12 && mfDiff > 0.02,
  `tri=${mfSummary.models[0]?.triangles} 模型占画面 ${(mfDiff * 100).toFixed(1)}%`);

// The same 20mm cube declared in inches has to reach the readout as 508mm, with the note visible.
await boot();
const mfInchSummary = await loadSample([sample.mfInch]);
const mfInchToast = (await page.textContent("#toast")) ?? "";
check("3MF 声明的单位折算为毫米",
  mfInchSummary.models[0]?.sizeMm.every((millimetres) => Math.abs(millimetres - 508) < 1) && mfInchToast.includes("×25.4"),
  `sizeMm=${mfInchSummary.models[0]?.sizeMm.join(" × ")} toast=${mfInchToast.slice(0, 70)}`);

// Same coordinates, two representation units, both with auxiliary SI declarations.
check("STEP 英寸按表示上下文换算为毫米", Math.abs(stepSummary.models[0]?.sizeMm[0] - 7) < 0.001);
const metreFile = path.join(tempDir, "metre.step");
await writeFile(metreFile, (await readFile(sample.step, "utf8"))
  .replace("CONVERSION_BASED_UNIT('inch',#155)", "CONVERSION_BASED_UNIT('METRE',#155)")
  .replace("LENGTH_MEASURE(25.4),#153", "LENGTH_MEASURE(1.0),#154"));
await boot();
const metreSummary = await loadSample([metreFile]);
check("STEP 显式 METRE 换算为毫米", Math.abs(metreSummary.models[0]?.sizeMm[0] - 7000 / 25.4) < 0.001);

await boot();
const igesSummary = await loadSample([sample.iges]);
check("IGES 加载", igesSummary.models[0]?.format === "iges" && igesSummary.models[0]?.triangles > 0, `tri=${igesSummary.models[0]?.triangles}`);

await boot();
const brepSummary = await loadSample([sample.brep]);
check("Prism 独立 BREP 装配生成网格", brepSummary.models[0]?.format === "brep" &&
  brepSummary.models[0]?.triangles > 1000 && brepSummary.models[0].sizeMm.every(x => x > 0));
await boot();
const truncated = path.join(tempDir, "truncated.bbrep");
await writeFile(truncated, "Open CASCADE Topology V4,\nLocations 1\n");
const broken = await loadSample([truncated]);
check("截断 BREP 拒绝加载", broken.models.length === 0 && (await page.innerText("#toast")).includes("BREP"));

await boot();
const multiSummary = await loadSample([sample.stl, sample.glb]);
check("多文件同时打开", multiSummary.models.length === 2, multiSummary.models.map((model) => model.name).join(", "));
await chooseMaterial("blue");
await openTool(page, "#sidebarToggle");
await page.locator("#modelList button.name").first().click();
await page.click("#sidebarClose");
await openTool(page, "#materialBtn");
check("材质仅应用到所选模型", await page.getAttribute('[data-material="gray"]', "aria-pressed") === "true" &&
  await page.evaluate(() => {
    const [stl, glb] = window.__mzViewer.stage.modelList;
    return stl.appearance.preset === "gray" && glb.appearance.preset === "blue";
  }));
await page.keyboard.press("Escape");

await boot();
await loadSample([junkFile]);
const junkToast = (await page.textContent("#toast")) ?? "";
check("不支持的格式给提示而不是静默失败", junkToast.includes("没识别到模型文件"), junkToast.slice(0, 60));

// ---------------------------------------------------------------- 3. display & interaction

await boot();
await loadSample([sample.step]);
const edgeFrame = await signature();
const displayTrigger = page.locator("#displayBtn");
const displayMenu = page.getByRole("menu", { name: "显示模式" });
const defaultEdges = await displayTrigger.textContent() === "带边线" &&
  await page.evaluate(() => window.__mzViewer.stage.active.edges?.visible === true);
const edgeFrameAgain = await signature();
await chooseDisplayMode(page, "solid");
const solidFrame = await signature();
const edgeDiff = diffRatio(edgeFrame, solidFrame);
check("打开 CAD 模型默认展示边线", edgeDiff > 0.002 && defaultEdges,
  `${(edgeDiff * 100).toFixed(2)}% 的画面采样格发生变化`);
check("边线模式像素稳定", diffRatio(edgeFrame, edgeFrameAgain) < 0.01, `${(diffRatio(edgeFrame, edgeFrameAgain) * 100).toFixed(2)}% 抖动`);

await chooseDisplayMode(page, "edges");
await page.waitForFunction(() => window.__mzViewer.stage.active.edges?.visible === true);
await chooseDisplayMode(page, "solid");
check("选择实体恢复实体模式", await displayTrigger.textContent() === "实体" && diffRatio(await signature(), solidFrame) < 0.01);
await displayTrigger.focus();
await page.keyboard.press("ArrowDown");
await page.waitForFunction(() => document.activeElement?.matches('#displayMenu [data-style="solid"][aria-checked="true"]'));
const displayOptions = await displayMenu.getByRole("menuitemradio").evaluateAll(items => items.map(item => item.getAttribute("aria-label")));
await page.keyboard.press("ArrowDown");
await page.keyboard.press("ArrowDown");
const keepsStyle = await displayTrigger.textContent() === "实体";
await page.keyboard.press("Enter");
const displayMenuWired = await page.evaluate(() => window.__mzViewer.summary().style === "wireframe" &&
  document.getElementById("displayMenu").matches(":popover-open") === false &&
  document.activeElement?.id === "displayBtn" && document.activeElement.textContent === "线框");
await displayTrigger.click();
await page.waitForFunction(() => document.activeElement?.matches('#displayMenu [data-style="wireframe"][aria-checked="true"]'));
await page.keyboard.press("Escape");
const escaped = await displayMenu.isHidden() && await displayTrigger.evaluate(element => element === document.activeElement);
await chooseDisplayMode(page, "solid");
await page.waitForFunction(() => window.__mzViewer.summary().style === "solid" && document.getElementById("progressWrap").hidden);
check("显示模式可用键盘切换，菜单勾选与工具栏同步", keepsStyle && displayMenuWired && escaped &&
  displayOptions.join("/") === "实体/带边线/线框/X 光");

await page.keyboard.press("w");
await page.keyboard.press("w");
await page.waitForFunction(() => window.__mzViewer.summary().style === "wireframe", null, { timeout: 30000 });
await page.waitForTimeout(600);
const wireFrame = await signature();
check("线框模式生效", meanLuminance(wireFrame) < meanLuminance(solidFrame) * 0.9,
  `实心亮度 ${meanLuminance(solidFrame).toFixed(1)} → 线框 ${meanLuminance(wireFrame).toFixed(1)}`);
await page.keyboard.press("w");
await page.waitForTimeout(300);
const xrayFrame = await signature();
check("X 光模式产生不同渲染，工具栏随快捷键更新", await displayTrigger.textContent() === "X 光" &&
  (await page.evaluate(() => window.__mzViewer.summary().style)) === "xray" && diffRatio(xrayFrame, solidFrame) > 0.01);
await page.keyboard.press("w");
await page.waitForTimeout(300);

await boot();
await loadSample([sample.stl]);
await displayTrigger.click();
check("STL 以实体显示并提示 CAD 边线不可用", await displayTrigger.textContent() === "实体" &&
  await displayMenu.getByRole("menuitemradio", { name: "带边线" }).isDisabled() &&
  (await displayMenu.getByRole("menuitemradio", { name: "实体" }).getAttribute("aria-checked")) === "true" &&
  await page.evaluate(() => window.__mzViewer.stage.active.edges === null));
await page.keyboard.press("Escape");

await openTool(page, "#sidebarToggle");
await page.locator(".model-item .icon-btn").first().click();
await page.waitForTimeout(300);
const hiddenState = await page.evaluate(() => window.__mzViewer.summary());
check("隐藏 / 显示模型", hiddenState.models[0].visible === false, `visible=${hiddenState.models[0].visible}`);
await page.locator(".model-item .icon-btn").first().click();
await page.waitForTimeout(300);
check("重新显示模型", (await page.evaluate(() => window.__mzViewer.summary())).models[0].visible === true);

const statsRaw = await page.textContent("#statsBox");
await page.locator("details").filter({ has: page.locator("#unitSelect") }).locator("summary").click();
await page.selectOption("#unitSelect", "cm");
await page.waitForTimeout(200);
const statsUnknown = await page.textContent("#statsBox");
check("未知源单位不随显示单位切换", statsRaw === statsUnknown && statsUnknown.includes("单位未知"));
await page.selectOption("#sourceUnitSelect", "mm");
await page.waitForTimeout(200);
const statsCm = await page.textContent("#statsBox");
check("指定源单位后显示厘米尺寸", statsUnknown !== statsCm && statsCm.includes("cm") && statsCm.includes("手动指定"), statsCm.match(/[\d.]+ × [\d.]+ × [\d.]+/)?.[0] ?? "");

await page.click("#sidebarClose");
await page.locator("#navCube").press("5");
await page.waitForTimeout(500);
const topViewPosition = await page.evaluate(() => {
  const camera = window.__mzViewer.stage.camera;
  return [camera.position.x, camera.position.y, camera.position.z];
});
await page.locator("#navCube").press("1");
await page.waitForTimeout(500);
const frontViewPosition = await page.evaluate(() => {
  const camera = window.__mzViewer.stage.camera;
  return [camera.position.x, camera.position.y, camera.position.z];
});
check("标准视图切换真的动了相机", topViewPosition[1] !== frontViewPosition[1] && Math.abs(frontViewPosition[2]) > Math.abs(frontViewPosition[0]),
  `顶 ${topViewPosition.map((v) => v.toFixed(1)).join(",")} → 前 ${frontViewPosition.map((v) => v.toFixed(1)).join(",")}`);

await openTool(page, "#sidebarToggle");
await page.click("#sectionDetails summary");
await page.check("#sectionToggle");
await page.fill("#sectionOffset", "0");
await page.dispatchEvent("#sectionOffset", "input");
await page.waitForTimeout(700);
const sectionZero = await signature();
await page.fill("#sectionOffset", "100");
await page.dispatchEvent("#sectionOffset", "input");
await page.waitForTimeout(700);
const sectionHundred = await signature();
const sectionBaseline = await baselineFrame();
const zeroVsEmpty = diffRatio(sectionZero, sectionBaseline);
const hundredVsEmpty = diffRatio(sectionHundred, sectionBaseline);
check("剖面切到 0% 时几何真的被裁掉", zeroVsEmpty < hundredVsEmpty * 0.2 && hundredVsEmpty > 0.05,
  `0% 残留 ${(zeroVsEmpty * 100).toFixed(1)}% vs 100% 完整 ${(hundredVsEmpty * 100).toFixed(1)}%`);
await page.uncheck("#sectionToggle");
await page.waitForTimeout(500);
const sectionOff = await signature();
check("关掉剖面后模型完整回来", diffRatio(sectionOff, sectionBaseline) > 0.05 && diffRatio(sectionOff, sectionHundred) < 0.05,
  `与完整态差异 ${(diffRatio(sectionOff, sectionHundred) * 100).toFixed(2)}%`);
await page.evaluate(() => window.__mzViewer.stage.section.set([{ axis: "y", ratio: 0.2, reversed: true }]));
await page.waitForFunction(() => document.querySelector("#sectionOffsetY")?.value === "20" &&
  document.querySelector("#sectionToggle")?.checked === true);
check("外部剖切 API 会同步面板", await page.evaluate(() =>
  document.querySelector("#sectionOffsetY")?.value === "20" &&
  document.querySelector("#sectionToggle")?.checked === true));
await page.evaluate(() => window.__mzViewer.stage.section.clear());

await page.click("#sidebarClose");
await page.click("#isoBtn");
await page.waitForFunction(() => {
  const stage = window.__mzViewer.stage;
  const direction = stage.camera.position.clone().sub(stage.controls.target).normalize();
  return Math.abs(direction.x - direction.z) < 1e-4 && Math.abs(direction.y / direction.x - 0.8) < 1e-4;
});
await page.click("#fitBtn");
await page.waitForTimeout(500);
const fittedFrame = await signature();
const fittedBox = diffBox(fittedFrame, await baselineFrame());
check("适应视图后模型撑满画面", fittedBox.widthRatio > 0.5 || fittedBox.heightRatio > 0.5,
  `跨度 ${(fittedBox.widthRatio * 100).toFixed(0)}% × ${(fittedBox.heightRatio * 100).toFixed(0)}%`);

const beforeRemove = (await page.evaluate(() => window.__mzViewer.summary())).models.length;
await openTool(page, "#sidebarToggle");
await page.click(".model-item .icon-btn:last-child");
await page.waitForTimeout(300);
const afterRemove = await page.evaluate(() => window.__mzViewer.summary());
check("移除模型", afterRemove.models.length === beforeRemove - 1 && afterRemove.models.length === 0);

// ---------------------------------------------------------------- 4. PWA

const manifestOk = await page.evaluate(async () => {
  const response = await fetch("./manifest.webmanifest");
  if (!response.ok) return `manifest ${response.status}`;
  const manifest = await response.json();
  const maskable = manifest.icons.some((icon) => icon.purpose === "maskable");
  return manifest.scope === "./" && maskable && manifest.display === "standalone" ? "ok" : JSON.stringify({ scope: manifest.scope, maskable });
});
check("manifest 可解析且含 maskable 图标、scope 相对路径", manifestOk === "ok", String(manifestOk));

const swState = await page.evaluate(async () => {
  const registration = await navigator.serviceWorker.getRegistration();
  if (registration === undefined || registration === null) return "未注册";
  const names = await caches.keys();
  const scope = encodeURIComponent(new URL(registration.scope).pathname);
  const shell = names.find((name) => name.startsWith(`shell-${scope}-`));
  const cache = await caches.open(shell);
  const keys = (await cache.keys()).map((request) => new URL(request.url).pathname);
  const unhashed = keys.filter((key) => /assets\/index\.(js|css)$/.test(key));
  return {
    scope: new URL(registration.scope).pathname,
    controlled: navigator.serviceWorker.controller !== null,
    shellCache: shell,
    entries: keys.length,
    hasHashedShell: unhashed.length === 0 && keys.some((key) => /assets\/index\.[\w-]+\.js$/.test(key)),
    hasWorker: keys.some((key) => key.endsWith("/wasm/prism/step-worker.js")),
    hasIcons: keys.some((key) => key.endsWith("/icons/icon-512.png")),
    names
  };
});
check("Service Worker 已注册并接管页面", swState.controlled === true && swState.scope === base, JSON.stringify({ scope: swState.scope, controlled: swState.controlled }));
if (remoteUrl === null) {
  check("SW 只清理本项目旧缓存，保留同源其他应用", swState.names.includes("unrelated-app") &&
    swState.names.includes("shell-%2Fother-app%2F-current") && !swState.names.includes(`shell-${encodeURIComponent(base)}-obsolete`));
}
check("外壳预缓存：哈希资源 + worker + 图标", swState.hasHashedShell === true && swState.hasWorker === true && swState.hasIcons === true,
  `${swState.entries} 个条目，缓存 ${(swState.names ?? []).join(", ")}`);

// The engine is warmed by the page (src/pwa/appEngine/cadEngineWarm.ts) and verified against the built
// bytes, because "it is in some cache" is exactly the claim that was wrong before.
const cadReady = await page
  .waitForFunction(() => window.__mzViewer?.cadEngine().status === "ready", null, { timeout: 150000 * timeoutScale })
  .then(() => true)
  .catch(() => false);
const cadCached = await page.evaluate(async () => {
  const sizes = {};
  const registration = await navigator.serviceWorker.getRegistration();
  const prefix = `cad-${encodeURIComponent(new URL(registration.scope).pathname)}-`;
  for (const name of await caches.keys()) {
    if (!name.startsWith(prefix)) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      if (response === undefined) continue;
      const blob = await response.blob();
      sizes[new URL(request.url).pathname.split("/").pop()] = blob.size;
    }
  }
  return sizes;
});
const localEngineSizes = {
  "kernel.js": (await stat(path.join(root, "dist", "wasm", "prism", "kernel.js"))).size,
  "prism.wasm": (await stat(path.join(root, "dist", "wasm", "prism", "prism.wasm"))).size
};
check("Prism 引擎完整进 SW 缓存（字节数与构建产物逐一对齐）",
  cadReady === true && cadCached["prism.wasm"] === localEngineSizes["prism.wasm"] && cadCached["kernel.js"] === localEngineSizes["kernel.js"],
  `状态=${await page.evaluate(() => window.__mzViewer.cadEngine().status)} wasm ${cadCached["prism.wasm"] ?? "缺失"}/${localEngineSizes["prism.wasm"]} js ${cadCached["kernel.js"] ?? "缺失"}/${localEngineSizes["kernel.js"]}`);

// ---------------------------------------------------------------- 5. offline

const offlineContext = page.context();
await page.evaluate(() => navigator.serviceWorker.ready);
// GitHub Pages pins cache-control: max-age=600, so without this the browser's own HTTP cache
// would serve "offline" requests and every offline check below would be meaningless.
const cdp = await offlineContext.newCDPSession(page);
await cdp.send("Network.clearBrowserCache");
await offlineContext.setOffline(true);
await boot(siteUrl, 20000).catch((error) => console.log(`   (离线重载警告: ${error.message})`));
const offlineBadge = await page.textContent("#backendBadge").catch(() => "离线且外壳未缓存");
check("清空 HTTP 缓存后断网重载仍能启动（外壳确实来自 SW）", offlineBadge === "WebGPU", String(offlineBadge));

const sourceSkill = await readFile(path.join(root, ".agents/skills/mz-3d-viewer/SKILL.md"), "utf8");
const offlineSkill = await page.evaluate(async () => {
  const link = document.querySelector('link[rel="help"][type="text/markdown"]');
  if (!link) return null;
  const response = await fetch(link.href);
  return response.ok ? response.text() : null;
}).catch(() => null);
check("断网读取页面声明的 Agent Skill", offlineSkill === sourceSkill, "与仓库 SKILL.md 内容比对");

const offlineStl = await loadSample([sample.stl]).catch(() => null);
check("断网打开 STL", offlineStl !== null && offlineStl.models.length === 1, offlineStl === null ? "失败" : `tri=${offlineStl.models[0].triangles}`);

await boot(siteUrl, 20000);
const offlineStep = await loadSample([sample.step]).catch(() => null);
check("断网打开 STEP（CAD 引擎来自 CAD 缓存）",
  offlineStep !== null && offlineStep.models[0]?.format === "step",
  offlineStep === null ? "失败" : `tri=${offlineStep.models[0]?.triangles} toast=${((await page.textContent("#toast")) ?? "").slice(0, 60)}`);
await offlineContext.setOffline(false);

// ---------------------------------------------------------------- 6. WebGPU startup failure

const unsupported = await browser.newPage({ serviceWorkers: "block" });
const startupErrors = [];
unsupported.on("pageerror", (error) => startupErrors.push(error.message));
await unsupported.addInitScript(() => {
  const gpu = location.search.includes("missing-gpu") ? undefined : { requestAdapter: async () => null };
  Object.defineProperty(navigator, "gpu", { value: gpu });
  window.webglContextsRequested = 0;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (name, ...args) {
    if (name.startsWith("webgl")) window.webglContextsRequested++;
    return getContext.call(this, name, ...args);
  };
});
for (const scenario of ["missing-gpu", "missing-adapter"]) {
  const url = new URL(siteUrl);
  url.searchParams.set(scenario, "1");
  await unsupported.goto(url.href);
  await unsupported.locator("#webgpuUnavailable").waitFor({ state: "visible" });
  check(`WebGPU 无法启动时显示提示（${scenario}）`,
    await unsupported.isHidden("#app") && startupErrors.length === 0 &&
    await unsupported.evaluate(() => window.webglContextsRequested === 0), startupErrors.join(" | "));
}
await unsupported.close();

// ---------------------------------------------------------------- 7. narrow screen

await page.setViewportSize({ width: 390, height: 844 });
await boot();
const initiallyClosed = !(await page.isVisible("#settingsPanel"));
const toggleVisible = await page.isVisible("#toolsToggle");
await openTool(page, "#sidebarToggle");
await page.waitForTimeout(400);
check("窄屏（390×844）：设置默认收起、工具按钮能展开", toggleVisible && initiallyClosed && await page.isVisible("#settingsPanel"));

const mobileSummary = await loadSample([sample.stl]);
const mobileCanvas = await page.evaluate(() => {
  const canvas = document.getElementById("view");
  return [canvas.clientWidth, canvas.clientHeight];
});
const mobileFrame = await signature();
check("窄屏下能打开并渲染模型", mobileSummary.models.length === 1 && mobileCanvas[0] === 390 && stdLuminance(mobileFrame) > 1,
  `canvas ${mobileCanvas.join("x")} tri=${mobileSummary.models[0]?.triangles}`);

// Responsive controls must remain reachable on small phones and in landscape.
for (const [width, height] of [[320, 568], [844, 390]]) {
  await page.setViewportSize({ width, height });
  await openTool(page, "#sidebarToggle");
  await page.click("#sidebarClose");
  await openTool(page, "#sidebarToggle");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.getElementById("sidebarToggle").getAttribute("aria-expanded") === "false");
  const layoutOk = await page.evaluate(() => {
    const controls = document.querySelectorAll(".topbar .btn:not(:disabled), .tool-dock .dock-btn:not(:disabled)");
    return [...controls].every((control) => {
      const box = control.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.height >= 44;
    }) && document.documentElement.scrollWidth <= innerWidth;
  });
  check(`触控布局 ${width}×${height}：按钮可达、面板可关闭`, layoutOk &&
    await page.getAttribute("#sidebarToggle", "aria-expanded") === "false");
  await openTool(page, "#materialBtn");
  await page.click('[data-material="blue"]');
  const panel = await page.locator("#materialPanel").boundingBox();
  check(`触控布局 ${width}×${height}：材质面板可用`, panel !== null &&
    panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= width && await page.getAttribute('[data-material="blue"]', "aria-pressed") === "true");
  await page.click('[data-material="gray"]');
  await page.keyboard.press("Escape");
}
await openTool(page, "#sidebarToggle");
await page.locator('#modelList button[title="移除"]').click();
await page.click("#sidebarClose");
check("移除最后一个模型恢复空状态", await page.isVisible("#emptyOpenBtn") &&
  await page.textContent("#statStatus") === "等待文件");

// ---------------------------------------------------------------- summary

await browser.close();
server?.kill();

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (failed.length > 0) {
  console.log("失败项：");
  for (const result of failed) {
    console.log(`  ✗ ${result.name} — ${result.detail}`);
  }
  process.exitCode = 1;
}
