/** Exercise picking, real measurements, scale and clipping against a running viewer. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chooseDisplayMode, openTool, pivotPixels } from "./viewerUi.mjs";

const url = process.argv.find((arg) => arg.startsWith("--url="))?.slice(6) ?? "http://127.0.0.1:8899/";
const cube = new URL("../samples/step/cube-10x10.stp", import.meta.url).pathname;
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function facePixels(page, points) {
  return page.evaluate(async (points) => {
    const viewer = window.__mzViewer;
    const image = new Image();
    image.src = await viewer.capture();
    await image.decode();
    const frame = document.createElement("canvas");
    frame.width = image.width;
    frame.height = image.height;
    const ctx = frame.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const point = viewer.stage.camera.position.clone();
    return points.map(([x, y, z]) => {
      const clip = point.set(x, y, z).project(viewer.stage.camera);
      const pixel = ctx.getImageData((clip.x + 1) * frame.width / 2, (1 - clip.y) * frame.height / 2, 1, 1);
      return [...pixel.data].slice(0, 3);
    });
  }, points);
}

async function outlinePixels(page) {
  return page.evaluate(async () => {
    const image = new Image();
    image.src = await window.__mzViewer.capture();
    await image.decode();
    const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d");
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    let amber = 0, blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 225 && data[i+1] > 150 && data[i+1] < 207 && data[i+2] < 82) amber++;
      if (data[i] < 85 && data[i+1] > 140 && data[i+1] < 195 && data[i+2] > 225) blue++;
    }
    return { amber, blue };
  });
}

async function verifyXraySelection(page) {
  const result = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const output = stage.viewport.output;
    const modes = [];
    const images = [];
    for (const mode of ["weighted", "sorted", "weighted"]) {
      stage.setTransparencyMode(mode);
      images.push(await stage.captureNextFrame());
      modes.push(stage.activeTransparency);
      if (mode === "sorted" && output.weighted) throw Error("Sorted mode retained the weighted pipeline");
    }
    const pixels = async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d");
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height).data;
    };
    const selected = await pixels(images[2]);
    stage.selectPart(null);
    const base = await pixels(await stage.captureNextFrame());
    stage.selectPart(0);
    // Weighted outlines include the background. Measure the added blue relative to the same unselected pixels.
    let blue = 0;
    for (let i = 0; i < base.length; i += 4) {
      if (selected[i+2] - selected[i] > base[i+2] - base[i] + 32) blue++;
    }
    return { supported: output.canWeight, modes, blue, restored: images[0] === images[2] };
  });
  const preferred = result.supported ? "weighted" : "sorted";
  assert.deepEqual(result.modes, [preferred, "sorted", preferred], "X-ray follows the active transparency route");
  assert(result.blue > 100 && result.restored, "selected silhouette survives transparency changes");
  console.log("✓ X-ray and selection", result);
}

async function hoverWorldPoint(page, coordinates) {
  const { x, y } = await page.evaluate((coordinates) => {
    const { stage } = window.__mzViewer;
    const point = stage.camera.position.clone().set(...coordinates).project(stage.camera);
    const view = document.getElementById("view").getBoundingClientRect();
    return { x: view.left + (point.x + 1) * view.width / 2, y: view.top + (1 - point.y) * view.height / 2 };
  }, coordinates);
  await page.mouse.move(x, y);
}

// Wheel over two different surfaces, at different depths, without clicking to set a pivot.
async function verifyCursorZoom(page) {
  for (const kind of ["orbit", "arcball", "trackball"]) {
    for (const projection of ["perspective", "orthographic"]) {
      await page.evaluate(async ([kind, projection]) => {
        const { stage, capture } = window.__mzViewer;
        stage.setController(kind);
        stage.setProjection(projection);
        stage.setStandardView("front", false);
        await capture();
      }, [kind, projection]);
      let worstDrift = 0;
      for (const [point, delta] of [[[-2, 0.4, 2], -120], [[2, -0.4, -2], 120]]) {
        const before = await page.evaluate(async point => {
          const { stage } = window.__mzViewer;
          const rect = document.getElementById("view").getBoundingClientRect();
          const ndc = stage.camera.position.clone().set(...point).project(stage.camera);
          const x = Math.round(rect.left + (ndc.x + 1) * rect.width / 2);
          const y = Math.round(rect.top + (1 - ndc.y) * rect.height / 2);
          const hit = await stage.pick(x, y, { exact: true });
          if (!hit?.localPoint) throw new Error("expected an off-centre surface under the wheel");
          const world = hit.mesh.localToWorld(hit.localPoint.clone());
          const scale = stage.camera.isOrthographicCamera ? stage.camera.zoom : 1 / stage.camera.position.distanceTo(stage.controls.viewTarget);
          return { x, y, world: world.toArray(), ndc: world.project(stage.camera).toArray(), scale };
        }, point);
        await page.mouse.move(before.x, before.y);
        await page.mouse.wheel(0, delta);
        await page.waitForFunction(({ scale, delta }) => {
          const { stage } = window.__mzViewer;
          const now = stage.camera.isOrthographicCamera ? stage.camera.zoom : 1 / stage.camera.position.distanceTo(stage.controls.viewTarget);
          return delta < 0 ? now > scale * 1.01 : now < scale * 0.99;
        }, { scale: before.scale, delta });
        const drift = await page.evaluate(async ({ world, ndc }) => {
          const { stage } = window.__mzViewer;
          const rect = document.getElementById("view").getBoundingClientRect();
          let maximum = 0;
          // Include successive damped Trackball steps, not just the wheel event's first frame.
          for (let i = 0; i < 35; i++) {
            await new Promise(requestAnimationFrame);
            const p = stage.camera.position.clone().set(...world).project(stage.camera);
            maximum = Math.max(maximum, Math.hypot((p.x - ndc[0]) * rect.width / 2, (p.y - ndc[1]) * rect.height / 2));
          }
          return maximum;
        }, before);
        assert(drift < 1, `${kind} ${projection}: cursor point drifted ${drift.toFixed(2)} CSS px`);
        worstDrift = Math.max(worstDrift, drift);
      }
      console.log(`✓ ${kind} ${projection}: wheel in/out cursor drift ≤ ${worstDrift.toFixed(2)} CSS px`);
    }
  }
}

/** Wait for a predicate, but report the assertion's own message instead of a generic timeout. */
async function expectSoon(page, predicate, message, argument = null) {
  try {
    await page.waitForFunction(predicate, argument, { timeout: 5000 });
  } catch {
    assert.fail(message);
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", (response) => { if (response.status() >= 400) errors.push(response.url()); });
  page.on("requestfailed", (request) => errors.push(request.url()));
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer !== undefined);
  await page.locator("#fileInput").setInputFiles(cube);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.format === "step" && document.getElementById("progressWrap").hidden);
  await page.evaluate(() => window.__mzViewer.stage.setActiveMaterial("gray"));
  assert(await page.getByRole("button", { name: "显示模式：带边线" }).isVisible(), "CAD starts with edges");
  await page.waitForFunction(() => window.__mzViewer.stage.active.edges?.visible &&
    window.__mzViewer.stage.active.edges.children.length > 0);
  await chooseDisplayMode(page, "solid");
  const faceCenters = await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    stage.setStandardView("iso", false);
    const { min, max } = stage.active.box;
    return ["x", "y", "z"].map((axis) => {
      const point = min.clone().lerp(max, 0.5);
      point[axis] = max[axis];
      return point.toArray();
    });
  });
  const originalPixels = await facePixels(page, faceCenters);
  const faces = originalPixels.map((pixel) => pixel[1]).sort((a, b) => a - b);
  assert(faces[1] - faces[0] >= 12 && faces[2] - faces[1] >= 12, `STEP face contrast: ${faces}`);
  await hoverWorldPoint(page, faceCenters[1]);
  await page.waitForFunction(() => window.__mzViewer.stage.hoveredSurface?.face);
  assert.deepEqual(await facePixels(page, faceCenters), originalPixels, "hover keeps the three face interiors intact");
  const hoverPixels = await outlinePixels(page);
  assert(hoverPixels.amber > 100 && hoverPixels.blue === 0, "visible amber hover contour");
  await page.mouse.down();
  await page.mouse.up();
  await expectSoon(page, () => window.__mzViewer.stage.active.selectedFace?.count === 6, "select one CAD face");
  const clickedPixels = await outlinePixels(page);
  assert(clickedPixels.blue > hoverPixels.amber && clickedPixels.amber === 0, "the thicker blue selection wins at the pointer");
  await hoverWorldPoint(page, faceCenters[2]);
  await page.waitForFunction(() => {
    const s = window.__mzViewer.stage;
    return s.hoveredSurface?.face && s.hoveredSurface.face.start !== s.active.selectedFace.start;
  });
  const adjacent = await outlinePixels(page);
  assert(adjacent.blue > 100 && adjacent.amber > 100, "adjacent selected and hovered faces have distinct contours");
  assert.deepEqual(await facePixels(page, faceCenters), originalPixels, "both contours leave the base surface intact");
  await page.mouse.move(200, 120);
  await page.waitForFunction(() => window.__mzViewer.stage.hoveredSurface === null);
  assert.equal((await outlinePixels(page)).amber, 0, "leaving the model clears the hover contour");
  await page.evaluate(() => window.__mzViewer.stage.selectPart(0));
  assert.deepEqual(await facePixels(page, faceCenters), originalPixels, "body selection preserves original shading");
  assert((await outlinePixels(page)).blue > 100);
  await page.evaluate(() => window.__mzViewer.stage.setDisplayStyle("xray"));
  assert(await page.evaluate(() => {
    const { parts, appearance } = window.__mzViewer.stage.active;
    const material = parts[0].mesh.material;
    const base = appearance.override.xray;
    return material === base && material.transparent && !material.depthWrite && material.opacity === base.opacity;
  }), "the selected body retains X-ray transparency");
  await verifyXraySelection(page);
  await page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    await stage.setDisplayStyle("wireframe");
    if (!stage.active.parts[0].mesh.material.wireframe) throw Error("selection turned the wireframe into a solid");
    await stage.setDisplayStyle("solid");
    stage.selectPart(null);
  });
  assert.deepEqual(await facePixels(page, faceCenters), originalPixels, "clearing restores the original shading");
  console.log("✓ visible CAD outlines preserve shading, X-ray and wireframe");
  await chooseDisplayMode(page, "edges");
  await page.waitForFunction(() => window.__mzViewer.stage.active.edges?.visible &&
    window.__mzViewer.stage.active.edges.children.length > 0);
  await page.locator(".projection-switch label:has(#projectionOrthographic)").click();
  await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    stage.setStandardView("front", false);
    await window.__mzViewer.capture();
  });
  assert(await page.evaluate(() => window.__mzViewer.stage.camera.isOrthographicCamera &&
    window.__mzViewer.stage.active.edges.visible));

  const directions = await page.locator(".cube-region").evaluateAll((buttons) => {
    const byKind = { face: new Set(), edge: new Set(), corner: new Set() };
    for (const button of buttons) {
      const kind = ["face", "edge", "corner"].find((kind) => button.classList.contains(kind + "-region"));
      byKind[kind].add(button.dataset.direction);
    }
    return Object.values(byKind).map((directions) => directions.size);
  });
  assert.deepEqual(directions, [6, 12, 8]);
  assert.equal(await page.locator(".cube-region").count(), 26, "each direction has exactly one hit target");
  for (const direction of ["0,1,1", "1,1,1"]) {
    await page.evaluate(() => window.__mzViewer.stage.setStandardView("front", false));
    await page.locator(`.cube-region[data-direction="${direction}"]`).click();
    await page.waitForFunction((expected) => {
      const { stage } = window.__mzViewer;
      const actual = stage.camera.position.clone().sub(stage.controls.target).normalize();
      const direction = actual.clone().set(...expected).normalize();
      return actual.distanceTo(direction) < 1e-5;
    }, direction.split(",").map(Number));
  }
  await page.evaluate(async () => {
    window.__mzViewer.stage.setStandardView("front", false);
    await window.__mzViewer.capture();
  });
  console.log("✓ NavCube offers all 26 directions and clicks snap to edges and corners");

  // The 10 mm STEP cube's front face sits perpendicular to the orthographic camera.
  async function facePoint(u, v) {
    return page.evaluate(([u, v]) => {
      const { stage } = window.__mzViewer;
      const box = stage.active.box;
      const point = box.min.clone().lerp(box.max, 0.5);
      point.x = box.min.x + (box.max.x - box.min.x) * u;
      point.y = box.min.y + (box.max.y - box.min.y) * v;
      point.z = box.max.z;
      point.project(stage.camera);
      const rect = document.getElementById("view").getBoundingClientRect();
      return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
    }, [u, v]);
  }
  async function clickFace(u, v) {
    const { x, y } = await facePoint(u, v);
    await page.mouse.click(x, y);
  }

  await page.waitForFunction(() => !window.__mzViewer.stage.isNavigationReduced);
  const faceCenter = await facePoint(0.5, 0.5);
  await page.mouse.move(faceCenter.x, faceCenter.y);
  await page.waitForFunction(() => {
    const model = window.__mzViewer.stage.active;
    return model.selectedPart === null && window.__mzViewer.stage.hoveredSurface?.face?.count === 6;
  });
  await page.mouse.move(360, 125);
  await page.waitForFunction(() => {
    const { appearance } = window.__mzViewer.stage.active;
    return appearance.surfaces[0].mesh.material === appearance.override.solid;
  });
  await clickFace(0.5, 0.5);
  await expectSoon(page, () => {
    const model = window.__mzViewer.stage.active;
    const mesh = model.parts[0].mesh;
    return model.selectedFace?.count === 6 && model.selectedEdge === null &&
      mesh.material === model.appearance.override.solid && model.appearance.outlines.get(mesh)?.marks.some(mark => mark.selected && mark.face?.count === 6);
  }, "face selection highlights only the picked CAD face");

  const edgePoint = await facePoint(0, 0.5);
  await page.mouse.move(edgePoint.x, edgePoint.y);
  await expectSoon(page, () => Boolean(window.__mzViewer.stage.hoveredSurface?.edge),
    "a visible edge takes priority over faces");
  await page.mouse.click(edgePoint.x, edgePoint.y);
  await expectSoon(page, () => {
    const { stage } = window.__mzViewer;
    const model = stage.active;
    return model.selectedEdge?.count === 1 && model.selectedFace === null &&
      window.__mzViewer.edgeOverlay(model.id).selectedVisible &&
      !window.__mzViewer.edgeOverlay(model.id).hoveredVisible &&
      !Array.isArray(model.parts[0].mesh.material);
  }, "edge selection retains the line overlay without highlighting either face");
  await page.mouse.click(360, 125);
  await expectSoon(page, () => window.__mzViewer.stage.active.selectedEdge === null,
    "clicking blank space clears the edge selection");
  console.log("✓ face mode picks a single CAD face or visible edge");

  await page.selectOption("#pickMode", "body");
  await page.mouse.move(faceCenter.x, faceCenter.y);
  await expectSoon(page, () => {
    const model = window.__mzViewer.stage.active;
    return model.appearance.outlines.get(model.parts[0].mesh)?.body === "hovered" &&
      model.parts[0].mesh.geometry.groups.length === 0;
  }, "body hover outlines the mesh");
  await clickFace(0.5, 0.5);
  // Picking is answered by the GPU, so a click settles a frame later than the pointerup event.
  await page.waitForFunction(() => window.__mzViewer.stage.active.selectedPart === 0);
  await page.mouse.move(faceCenter.x + 5, faceCenter.y);
  await expectSoon(page, () => {
    const { appearance } = window.__mzViewer.stage.active;
    return appearance.outlines.get(appearance.surfaces[0].mesh)?.body === "selected";
  }, "selection stays highlighted when hovered again");
  await page.mouse.click(360, 125);
  await page.waitForFunction(() => window.__mzViewer.stage.active.selectedPart === null);
  await openTool(page, "#measureBtn");
  await page.mouse.move(faceCenter.x, faceCenter.y);
  await expectSoon(page, () => {
    const { appearance } = window.__mzViewer.stage.active;
    return appearance.surfaces[0].mesh.material === appearance.override.solid && appearance.outlines.size === 0;
  }, "measurement suppresses hover");
  await clickFace(0.01, 0.01);
  await clickFace(0.99, 0.01);
  await page.waitForFunction(() => document.getElementById("measureValue").textContent === "10 mm");
  assert(await page.isVisible("#measureOverlay"));
  await page.selectOption("#measureMode", "angle");
  await clickFace(0.99, 0.01);
  await clickFace(0.01, 0.01);
  await clickFace(0.01, 0.99);
  await page.waitForFunction(() => document.getElementById("measureValue").textContent === "90°");
  await page.click("#measureReset");
  assert(await page.isHidden("#measureOverlay"));
  assert.match(await page.textContent("#scaleBar"), /\d mm/);
  await page.click("#measureClose");
  console.log("✓ hover, selection priority, snapped 10 mm ruler, 90° angle and scale");

  await openTool(page, "#sidebarToggle");
  await page.locator("#sectionDetails > summary").click();
  await page.check("#sectionToggle");
  await page.check("#sectionY");
  await page.click("#sectionFlipY");
  await page.click("#sidebarClose");
  async function canPick(u, v) {
    const { x, y } = await facePoint(u, v);
    return page.evaluate(async ({ x, y }) => (await window.__mzViewer.stage.pick(x, y)) !== null, { x, y });
  }
  assert.equal(await canPick(0.25, 0.75), true);
  assert.equal(await canPick(0.75, 0.75), false);
  assert.equal(await canPick(0.25, 0.25), false);
  console.log("✓ X + reversed Y clipping is respected by canvas picking");

  await page.locator("#fileInput").setInputFiles(new URL("../samples/stl/rack.stl", import.meta.url).pathname);
  await page.waitForFunction(() => window.__mzViewer.stage.modelList.length === 2 && document.getElementById("progressWrap").hidden);
  await openTool(page, "#sidebarToggle");
  await page.uncheck("#sectionToggle");
  await page.check("#lightBackground");
  await page.click("#fitAllBtn");
  assert(await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    const bounds = stage.modelList[0].box.clone().union(stage.modelList[1].box);
    return bounds.getCenter(bounds.min.clone()).distanceTo(stage.controls.target) < 1e-6 &&
      stage.active === stage.modelList[1] && stage.scene.background.getHex() === 0xc4cbd0;
  }), "fit all frames the scene without changing selection");
  assert(await page.isHidden("#scaleBar"), "unknown STL units do not display a physical scale");
  await page.locator(".projection-switch label:has(#projectionPerspective)").click();
  assert(await page.evaluate(() => window.__mzViewer.stage.camera.isPerspectiveCamera &&
    window.__mzViewer.stage.modelList[0].edges.visible && window.__mzViewer.stage.active.edges === null));
  await chooseDisplayMode(page, "solid");
  assert(await page.evaluate(() => !window.__mzViewer.stage.modelList[0].edges.visible && window.__mzViewer.stage.active.edges === null));
  console.log("✓ fit all, light background and scale limited to known units");

  // Two faces have the same surface normal and material. Their depth alone must change the tone.
  await page.click("#brandLink");
  await page.locator("#fileInput").setInputFiles({
    name: "depth-steps.obj",
    mimeType: "model/obj",
    buffer: Buffer.from("v -3 -1 2\nv -1 -1 2\nv -1 1 2\nv -3 1 2\nv 1 -1 -2\nv 3 -1 -2\nv 3 1 -2\nv 1 1 -2\nf 1 2 3 4\nf 5 6 7 8\n")
  });
  await page.waitForFunction(() => window.__mzViewer.stage.active?.format === "obj" && document.getElementById("progressWrap").hidden);
  await page.locator(".projection-switch label:has(#projectionOrthographic)").click();
  await page.evaluate(() => window.__mzViewer.stage.setStandardView("front", false));
  const [near, far] = (await facePixels(page, [[-2, 0, 2], [2, 0, -2]])).map((pixel) => pixel[1]);
  assert(near - far >= 12 && far > 30, `parallel face depth cue: ${near} / ${far}`);
  // Cursor pivot: a left press on geometry marks the rotation centre under the pointer.
  await page.evaluate(async () => {
    window.__mzViewer.stage.setStandardView("front", false);
    await window.__mzViewer.capture();
  });
  const pivotPoint = await facePoint(0.25, 0.5);
  await page.mouse.move(pivotPoint.x, pivotPoint.y);
  await page.mouse.down();
  await page.mouse.move(pivotPoint.x + 70, pivotPoint.y + 24, { steps: 6 });
  const marker = await pivotPixels(page, pivotPoint);
  await page.mouse.up();
  assert(marker && marker.width >= 21 && marker.height >= 21, "the rotation marker is drawn into the orthographic canvas");
  assert(marker.offset < 2, `the marker sits on the pressed point (${marker.offset}px)`);
  await page.waitForTimeout(650);
  assert.equal(await pivotPixels(page, pivotPoint), null, "the marker disappears after rotation stops");
  console.log("✓ cursor pivot is visible in the canvas at the pressed point and clears after rotation");
  await verifyCursorZoom(page);

  await page.click("#brandLink");
  await page.locator("#fileInput").setInputFiles(indexedInstances());
  await page.waitForFunction(() => window.__mzViewer.stage.active?.format === "gltf" &&
    document.getElementById("progressWrap").hidden);
  const instances = await page.evaluate(async () => {
    const { stage, capture } = window.__mzViewer;
    stage.setStandardView("front", false);
    await capture();
    const mesh = stage.active.parts[0].mesh;
    const rect = stage.renderer.domElement.getBoundingClientRect();
    const hitAt = (x, y, snap) => {
      const point = mesh.position.clone().set(x, y, 0).applyMatrix4(mesh.matrixWorld).project(stage.camera);
      return stage.pick(rect.left + (point.x + 1) * rect.width / 2,
        rect.top + (1 - point.y) * rect.height / 2, { exact: true, snap });
    };
    const left = await hitAt(-2, 0, false);
    const empty = await hitAt(0, 0, false);
    const right = await hitAt(2, 0, false);
    // Two CSS pixels or less from the indexed triangle's top vertex.
    const snapped = await hitAt(2, 0.49, true);
    return {
      leftX: left?.localPoint?.x, rightX: right?.localPoint?.x, empty: empty === null,
      index: snapped?.triangleIndex, vertex: snapped?.localPoint?.toArray()
    };
  });
  assert(instances.leftX < -1.99 && instances.rightX > 1.99 && instances.empty, JSON.stringify(instances));
  assert.equal(instances.index, 0, "the indexed snap pass returns the hit triangle");
  assert.deepEqual(instances.vertex, [2, 0.5, 0], "snap preserves the selected instance transform");
  console.log("✓ glTF indexed instances use their visible positions, including the snapped vertex");

  await page.click("#brandLink");
  await page.evaluate(() => window.__mzViewer.stage.setDisplayStyle("edges"));
  await page.locator("#fileInput").setInputFiles(new URL("../samples/step/conical-surface.step", import.meta.url).pathname);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.edges?.visible);
  await page.selectOption("#pickMode", "face");
  const curve = await page.evaluate(async () => {
    const { stage, capture } = window.__mzViewer;
    stage.setStandardView("iso", false);
    await capture();
    const rect = stage.renderer.domElement.getBoundingClientRect();
    for (const line of stage.active.edges.children) {
      const start = line.geometry.getAttribute("instanceStart");
      const end = line.geometry.getAttribute("instanceEnd");
      const point = stage.controls.target.clone();
      for (let i = 0; i < start.count; i += Math.max(1, Math.floor(start.count / 50))) {
        point.set((start.getX(i) + end.getX(i)) / 2, (start.getY(i) + end.getY(i)) / 2,
          (start.getZ(i) + end.getZ(i)) / 2).applyMatrix4(line.matrixWorld).project(stage.camera);
        const x = rect.left + (point.x + 1) * rect.width / 2;
        const y = rect.top + (1 - point.y) * rect.height / 2;
        const hit = await stage.pick(x, y, { inspect: true });
        if (hit?.edge?.count > 1) return { x, y, count: hit.edge.count };
      }
    }
    return null;
  });
  assert(curve !== null, "the conical STEP fixture has a pickable multi-segment edge");
  await page.mouse.click(curve.x, curve.y);
  await expectSoon(page, (count) => window.__mzViewer.stage.active.selectedEdge?.count === count,
    "clicking a curved edge selects all of its segments", curve.count);
  console.log(`✓ curved CAD edge selects all ${curve.count} tessellated segments`);

  await page.click("#brandLink");
  await page.locator("#fileInput").setInputFiles(["cube.obj", "cube.mtl", "cube-texture.png"]
    .map(file => new URL("../samples/obj/" + file, import.meta.url).pathname));
  await page.waitForFunction(() => window.__mzViewer.stage.active?.format === "obj" &&
    document.getElementById("progressWrap").hidden);
  await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    await stage.setDisplayStyle("solid");
    stage.setActiveMaterial("original");
    stage.setStandardView("front", false);
    stage.selectPart(0);
  });
  assert(await page.evaluate(() => {
    const { parts, appearance } = window.__mzViewer.stage.active;
    const mesh = parts[0].mesh;
    const base = appearance.byMesh.get(mesh).material;
    return base.map?.image && mesh.material === base;
  }), "outlining preserves the imported material and texture");
  // Sample cell centres. The 20 mm face maps the eight checkerboard cells per side.
  const checks = await facePixels(page, [-8.75, -6.25, -3.75, -1.25].map(x => [x, -8.75, 10]));
  const values = checks.map(([r, g, b]) => r + g + b);
  assert(Math.max(...values) - Math.min(...values) > 60, "the checkerboard remains visible on the selected part");
  console.log("✓ original OBJ texture stays visible inside the selection outline");

  await page.click("#brandLink");
  await page.locator("#fileInput").setInputFiles({
    name: "occlusion.obj", mimeType: "text/plain",
    buffer: Buffer.from("o front\nv -3 -3 1\nv 3 -3 1\nv 3 3 1\nv -3 3 1\nf 1 2 3 4\n" +
      "o rear\nv -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nf 5 6 7 8\n")
  });
  await page.waitForFunction(() => window.__mzViewer.stage.active?.parts.length === 2 && document.querySelector("#progressWrap").hidden);
  await page.evaluate(async () => {
    const stage = window.__mzViewer.stage;
    stage.setStandardView("front", false);
    await stage.setDisplayStyle("edges");
    stage.selectPart(stage.active.parts.findIndex(({ mesh }) => mesh.name === "rear"));
  });
  assert.equal((await outlinePixels(page)).blue, 0, "occluding solid hides the rear selection contour");
  await page.evaluate(() => {
    const stage = window.__mzViewer.stage;
    stage.setPartVisible(stage.active.parts.findIndex(({ mesh }) => mesh.name === "front"), false);
  });
  assert((await outlinePixels(page)).blue > 100, "revealing the rear part reveals its contour");
  console.log("✓ selected contours respect foreground occlusion and part visibility");
  assert.deepEqual(errors, []);
  console.log(`✓ gray shading: STEP face tones ${faces.join(" / ")}; parallel faces ${near} / ${far}`);
} finally {
  await browser.close();
}


function indexedInstances() {
  const positions = Float32Array.of(-0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0.5, 0);
  const translations = Float32Array.of(-2, 0, 0, 2, 0, 0);
  const indices = Uint16Array.of(0, 1, 2);
  const buffer = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(translations.buffer), Buffer.from(indices.buffer)]);
  const document = {
    asset: { version: "2.0" },
    extensionsUsed: ["EXT_mesh_gpu_instancing"],
    extensionsRequired: ["EXT_mesh_gpu_instancing"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }],
    meshes: [{ primitives: [{ indices: 2, attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString("base64")}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: translations.byteLength },
      { buffer: 0, byteOffset: positions.byteLength + translations.byteLength, byteLength: indices.byteLength }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0] },
      { bufferView: 1, componentType: 5126, count: 2, type: "VEC3", min: [-2, 0, 0], max: [2, 0, 0] },
      { bufferView: 2, componentType: 5123, count: 3, type: "SCALAR" }
    ]
  };
  return { name: "indexed-instances.gltf", mimeType: "model/gltf+json", buffer: Buffer.from(JSON.stringify(document)) };
}
