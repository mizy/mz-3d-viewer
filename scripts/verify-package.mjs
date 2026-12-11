/**
 * Smoke test for the publishable package: serves the repository (so dist-lib, node_modules and
 * samples are reachable) and drives scripts/package-demo.html through real imports of dist-lib.
 *
 * It checks the three things a consumer would hit first: STEP through the OpenCascade worker,
 * 3MF with its declared unit, and the headless `parseModel` path.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { pivotPixels } from "./viewerUi.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = 8897;
const base = `http://127.0.0.1:${port}`;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".stl": "model/stl",
  ".stp": "application/step",
  ".step": "application/step",
  ".3mf": "model/3mf"
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", base);
  const target = path.join(root, decodeURIComponent(url.pathname));
  if (!target.startsWith(root)) {
    response.writeHead(403).end("outside root");
    return;
  }
  try {
    const info = await stat(target);
    if (info.isDirectory()) {
      response.writeHead(404).end("not found");
      return;
    }
    const body = await readFile(target);
    response.writeHead(200, { "content-type": MIME[path.extname(target)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404).end("not found");
  }
});
await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));

const gpuArgs = ["--enable-unsafe-webgpu"];
if (process.platform === "linux") {
  gpuArgs.push("--enable-features=Vulkan", "--use-angle=vulkan", "--disable-vulkan-surface");
}
if (process.platform === "darwin") gpuArgs.push("--use-angle=metal");
const browser = await chromium.launch({ channel: "chrome", args: gpuArgs });
const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
const errors = [];
page.on("pageerror", (error) => {
  errors.push(error.message);
  if (process.env.CI) console.error(error.message);
});
page.on("response", (response) => {
  const url = response.url();
  if (response.status() >= 400 && !url.endsWith("/favicon.ico")) errors.push(`${response.status()} ${url}`);
});
page.on("console", (message) => {
  // A 404 already arrives through the response listener with its URL attached.
  if (message.type() === "error" && !message.text().includes("Failed to load resource")) {
    errors.push(message.text());
    if (process.env.CI) console.error(message.text());
  }
});

async function checkInPage(label, evaluate, input) {
  const deadline = new AbortController();
  try {
    return await Promise.race([
      page.evaluate(evaluate, input),
      delay(30000, undefined, { signal: deadline.signal }).then(() => {
        throw new Error(`${label} timed out. Browser errors: ${errors.join(" | ")}`);
      })
    ]);
  } finally {
    deadline.abort();
  }
}

try {
  const cpu = await browser.newPage();
  try {
    // No import map: resolving a bare Three dependency here would fail.
    await cpu.route("**/cpu-reader.html", route => route.fulfill({ contentType: "text/html", body: "<title>CPU reader</title>" }));
    await cpu.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined, configurable: true }));
    await cpu.goto(`${base}/cpu-reader.html`);
    const result = await cpu.evaluate(async () => {
      const { readSurfaceData, probePressure } = await import("/dist-lib/data.js");
      const file = async path => new File([await (await fetch(path)).blob()], path.split("/").pop());
      const cad = await readSurfaceData(await file("/samples/step/cube-10x10.stp"));
      const cube = await readSurfaceData(await file("/samples/stl/cube-10x10.stl"));
      const facet = "facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet";
      const solids = ["solid-shell", "endfacet"].map(name => `solid ${name}\n${facet}\nendsolid ${name}`).join("\n");
      const ascii = await readSurfaceData(new File([solids], "named.stl"));
      const field = await readSurfaceData(await file("/samples/pressure/plate.vtp"));
      return { stl: [cube.parts[0].position.length / 9, ascii.parts[0].bounds, ascii.parts[0].normal[2], ascii.parts[0].groups.map(group => group.name)], gpu: Boolean(navigator.gpu), hasScene: "root" in cad, parts: cad.parts.length,
        triangles: cad.parts[0].index.length / 3, p: probePressure(field.parts[0], 0, [0, 0, 0]) };
    });
    assert.deepEqual(result, { stl: [12, [0, 0, 0, 1, 1, 0], 1, ["solid-shell", "endfacet"]], gpu: false, hasScene: false, parts: 1, triangles: 12, p: 100 });
    console.log("✓ CPU data entry decodes binary/ASCII STL, STEP and VTP and probes pressure without Three or WebGPU");
  } finally { await cpu.close(); }

  await page.goto(`${base}/scripts/package-demo.html`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });

  const meta = await page.evaluate(() => {
    const { presets, detect, viewer } = window.__pkg;
    const adapter = viewer.stage.renderer.backend.device.adapterInfo;
    return {
      presets, detect, backend: viewer.backend,
      adapter: { vendor: adapter?.vendor, architecture: adapter?.architecture, device: adapter?.description }
    };
  });
  assert.deepEqual(meta.presets, ["fast", "standard", "fine"], "quality presets exported");
  assert.equal(meta.detect, "step", "detectFormat exported");
  assert.equal(meta.backend, "webgpu");
  console.log(`✓ 包入口导出可用（backend=${meta.backend}，Chrome ${browser.version()}）`);
  console.log(`WebGPU adapter: ${JSON.stringify(meta.adapter)}`);

  const stepFixture = ["/samples/step/conical-surface.step"];
  const step = await page.evaluate((urls) => window.__pkg.load(urls), stepFixture);
  const coarseStep = await page.evaluate((urls) => window.__pkg.load(urls, "fast"), stepFixture);
  assert(step[0].triangles > coarseStep[0].triangles, "viewer quality defaults to fine and load can override it");
  assert.equal(step[0].format, "step");
  assert.equal(step[0].mmPerUnit, 1, "STEP is millimetres");
  assert(step[0].meshes > 0, "STEP produced geometry");
  console.log(`✓ STEP 经 worker 解析（${step[0].meshes} 个网格，单位 mm）`);

  const three = await page.evaluate(() => window.__pkg.load(["/samples/3mf/inches.3mf"]));
  assert.equal(three[0].format, "3mf");
  assert.equal(three[0].mmPerUnit, 25.4, "3MF keeps its declared inch unit");
  console.log(`✓ 3MF 解析并折算声明单位（mmPerUnit=${three[0].mmPerUnit}）`);

  const paintedFaces = await page.evaluate(async () => {
    const { parseModel } = await import("/dist-lib/index.js");
    const source = await (await fetch("/samples/step/cube-10x10.stp")).text();
    const style = source.slice(source.indexOf("#205=PRESENTATION_STYLE_ASSIGNMENT"), source.lastIndexOf("ENDSEC;"));
    const red = style.replace(/#(\d+)/g, (_, id) => "#" + (Number(id) + 1000)).replace("0.,0.,0.", "1.,0.,0.");
    const file = new File([source.replace("(#13),#189", "(#13,#1500),#189")
      .replace("#211=COLOUR_RGB", red + "\n#1500=STYLED_ITEM('',(#1205),#101);\n#211=COLOUR_RGB")], "two-colors.step");
    const parsed = await parseModel(file);
    const part = parsed.data.parts[0];
    const mesh = parsed.root.children[0];
    const colors = part.colors;
    if (!colors) return null;
    const redVertices = Array.from(colors).filter((v, i) => i % 3 === 0 && v === 1).length;
    return { redVertices, blackVertices: colors.length / 3 - redVertices, base: part.color,
      valid: mesh.material.vertexColors && mesh.geometry.attributes.color.array === colors &&
        colors.every((v, i) => i % 3 === 0 ? (v === 0 || v === 1) : v === 0) };
  });
  assert.deepEqual(paintedFaces, { redVertices: 4, blackVertices: 20, base: [0, 0, 0], valid: true });
  console.log("✓ STEP preserves an explicit red CAD face on a black solid in shared CPU and render buffers");

  const headless = await page.evaluate(() => window.__pkg.parseOnly("/samples/stl/rack.stl"));
  assert.equal(headless.format, "stl");
  assert.equal(headless.mmPerUnit, null, "STL declares no unit, and the package says so");
  assert(headless.meshes > 0, "headless parse returned geometry");
  console.log(`✓ 无渲染器的 parseModel 路径（${headless.meshes} 个网格，单位未知）`);
  const parity = await page.evaluate(async () => {
    const { parseModel, readSurfaceData } = await import("/dist-lib/index.js");
    const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
    const facet = "facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1e0 0 0\nvertex 0 1 0\nendloop\nendfacet";
    const text = ["one", "two"].map(name => `solid ${name}\n${facet}\nendsolid ${name}`).join("\n");
    const binary = await (await fetch("/samples/stl/cube-10x10.stl")).arrayBuffer();
    new Uint8Array(binary).set([...new TextEncoder().encode("solid COLOR="), 127, 254, 31, 128]);
    new DataView(binary).setUint16(84 + 48, 0x8000, true);
    const files = [new File(["\ufeff", text], "two.stl"), new File([binary], "cube.stl")];
    for (const file of files) {
      const model = await parseModel(file);
      const geometry = model.root.geometry;
      const part = model.data.parts[0];
      const reference = new STLLoader().parse(await file.arrayBuffer());
      for (const attribute of ["position", "normal", "color"]) {
        const values = geometry.getAttribute(attribute)?.array;
        const expected = reference.getAttribute(attribute)?.array;
        if (values !== part[attribute === "color" ? "colors" : attribute] ||
            values?.length !== expected?.length || values?.some((v, i) => v !== expected[i])) return false;
      }
      if (!model.root.isMesh || model.root.name !== file.name || geometry.alpha !== reference.alpha ||
          JSON.stringify(geometry.groups) !== JSON.stringify(reference.groups) ||
          JSON.stringify(geometry.userData.groupNames) !== JSON.stringify(reference.userData.groupNames)) return false;
      geometry.dispose();
      model.root.material.dispose();
      reference.dispose();
    }
    const controller = new AbortController();
    const pending = readSurfaceData(files[0], { signal: controller.signal });
    controller.abort();
    const aborted = await pending.then(() => false, e => e.name === "AbortError");
    const invalid = await readSurfaceData(new File([binary.slice(0, 100)], "truncated.stl")).then(() => false, () => true);
    return aborted && invalid;
  });
  assert(parity, "STL arrays, named solids, Magics colors, cancellation and invalid files");
  console.log("✓ ASCII solids and binary colors match the previous STL decoder; the SDK mesh shares CPU arrays");
  const gltf = await checkInPage("Headless GLB parsing", () => window.__pkg.parseOnly("/samples/gltf/Duck.glb"));
  assert.equal(gltf.format, "gltf");
  assert.equal(gltf.warnings, 0, "headless glTF can check compressed texture support without a renderer");
  assert(gltf.meshes > 0);
  console.log("✓ 无渲染器的 glTF 解析");

  // Read actual WebGPU pixels. A headless software compositor may present an empty canvas
  // even after drawing correctly to a GPU render target.
  const painted = await checkInPage("Rendered GPU target", async () => {
    const { RenderTarget } = await import("/node_modules/three/build/three.webgpu.js");
    const { viewer, style, edges } = window.__pkg;
    const { renderer, scene, camera } = viewer.stage;
    const target = new RenderTarget(64, 48);
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      try {
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(previous);
      }
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 64, 48);
      let lit = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        const delta = Math.abs(pixels[offset] - pixels[0]) +
          Math.abs(pixels[offset + 1] - pixels[1]) + Math.abs(pixels[offset + 2] - pixels[2]);
        if (delta > 30) lit++;
      }
      return { lit, style: style(), edges: edges() };
    } finally {
      target.dispose();
    }
  });
  assert(painted.lit > 20, `GPU target did not show the model (${painted.lit} pixels). Browser errors: ${errors.join(" | ")}`);
  assert.equal(painted.style, "edges", "默认带边线显示");
  assert.equal(painted.edges, false, "活动的 3MF 网格不生成 CAD 边线");
  console.log(`✓ 渲染出画面（模型像素 ${painted.lit}，显示模式 ${painted.style}，边线 ${painted.edges}）`);

  const pick = await checkInPage("CAD face and edge picking", async () => {
    const { viewer, load } = window.__pkg;
    viewer.clear();
    await load(["/samples/step/cube-10x10.stp"]);
    const { stage } = viewer;
    stage.setStandardView("front", false);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rect = document.getElementById("view").getBoundingClientRect();
    const hit = await stage.pick(rect.left + rect.width / 2, rect.top + rect.height / 2, { exact: true });
    const { min, max } = stage.active.box;
    const leftEdge = min.clone().set(min.x, (min.y + max.y) / 2, max.z).project(stage.camera);
    const edge = await stage.pick(rect.left + (leftEdge.x + 1) * rect.width / 2,
      rect.top + (1 - leftEdge.y) * rect.height / 2, { inspect: true });
    return {
      face: hit?.face != null && hit?.localPoint != null && Number.isFinite(hit.localPoint.z),
      edge: edge?.edge?.count === 1
    };
  });
  assert.deepEqual(pick, { face: true, edge: true }, "the built package picks both CAD faces and edges with WebGPU");

  const pivotPoint = await page.evaluate(() => {
    const { stage } = window.__pkg.viewer;
    const { min, max } = stage.active.box;
    const p = min.clone().lerp(max, 0.35);
    p.z = max.z;
    p.project(stage.camera);
    const rect = stage.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
  });
  await page.mouse.move(pivotPoint.x, pivotPoint.y);
  // Hold the actual press pick, not whichever hover/readback happens to run first.
  await page.evaluate(() => {
    const { stage } = window.__pkg.viewer;
    const pick = stage.pick;
    const gate = new Promise(resolve => { window.releasePivotReadback = resolve; });
    stage.pick = async function (x, y, options) {
      if (!options?.pointAtPress) return pick.call(this, x, y, options);
      window.pivotPressStarted = true;
      const result = await pick.call(this, x, y, options);
      await gate;
      window.pivotPressResolved = true;
      stage.pick = pick;
      return result;
    };
  });
  await page.mouse.down();
  await page.waitForFunction(() => window.pivotPressStarted);
  await page.mouse.move(pivotPoint.x + 65, pivotPoint.y + 20, { steps: 6 });
  await page.evaluate(() => window.releasePivotReadback());
  await page.waitForFunction(() => window.pivotPressResolved);
  let marker = null;
  for (let frame = 0; frame < 12 && !marker; frame++) {
    marker = await pivotPixels(page, pivotPoint, { gpuTarget: true });
  }
  await page.mouse.up();
  assert(marker && marker.width >= 21 && marker.width <= 26 && marker.height >= 21 && marker.offset < 2,
    `the embedded perspective canvas draws a small, centred rotation marker (${JSON.stringify(marker)})`);
  await page.waitForTimeout(650);
  assert.equal(await pivotPixels(page, pivotPoint, { gpuTarget: true }), null, "the embedded marker clears after rotation");
  console.log("✓ createModelViewer renders the rotation pivot in an embedded canvas");

  const clock = await checkInPage("on-demand renderer clock", async () => {
    const { stage } = window.__pkg.viewer;
    const { renderer } = stage;
    // This test is about the SDK clock, not damping from the preceding drag.
    stage.setGraphicsMode("quality");
    stage.setStandardView("front", false);
    await stage.captureNextFrame();
    let ticks = 0;
    await new Promise(resolve => {
      renderer.setAnimationLoop(() => {
        if (++ticks === 3) renderer.setAnimationLoop(null).then(resolve);
      });
    });
    // Drain the draw already queued by the final tick or the pivot cleanup.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const stopped = renderer.info.frame;
    await new Promise(resolve => setTimeout(resolve, 150));
    const idle = renderer.info.frame === stopped && ticks === 3;
    await stage.captureNextFrame();
    return { idle, woke: renderer.info.frame > stopped };
  });
  assert.deepEqual(clock, { idle: true, woke: true }, "SDK animation can opt in, stop and resume on-demand rendering");
  const cancelled = await page.evaluate(async () => {
    const viewer = window.__pkg.viewer;
    const capture = viewer.stage.captureNextFrame();
    viewer.dispose();
    return capture.then(() => false, error => error.message === "Viewer disposed");
  });
  assert(cancelled, "disposing a viewer cancels pending frames and settles queued screenshots");

  const unavailable = await page.evaluate(async () => {
    const { createModelViewer, WebGPUUnavailableError } = await import("/dist-lib/index.js");
    Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    try {
      await createModelViewer(document.createElement("canvas"));
      return false;
    } catch (error) {
      return error instanceof WebGPUUnavailableError;
    } finally {
      delete navigator.gpu;
    }
  });
  assert(unavailable, "the SDK exposes an error when WebGPU is unavailable");

  assert.deepEqual(errors, [], `控制台不应有错误：${errors.join(" | ")}`);
  console.log("\n包冒烟测试通过：dist-lib 可被外部以 ESM 方式引用，OCCT 资源默认从包内解析。");
} finally {
  await browser.close();
  server.close();
}
