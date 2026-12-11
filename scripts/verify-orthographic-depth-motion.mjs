/** A close orthographic inspection must not cut a face as the camera origin moves past it. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6) ?? "http://localhost:8901/";
const browser = await chromium.launch({ channel: "chrome", headless: true, args: chromeGpuArgs });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 640 }, serviceWorkers: "block" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
  const upload = (name, data) => ({ name, mimeType: "text/plain", buffer: Buffer.from(data) });
  const obj = "mtllib motion.mtl\n" + [8, -6].map((z, i) =>
    `o ${i ? "Back" : "Front"}\nusemtl ${i ? "green" : "red"}\n` +
    [[-12, -12], [12, -12], [12, 12], [-12, 12]].map(([x,y]) => `v ${x} ${y} ${z}\n`).join("") +
    `f ${1+i*4} ${2+i*4} ${3+i*4} ${4+i*4}\n`).join("");
  await page.locator("#fileInput").setInputFiles([upload("motion.obj", obj),
    upload("motion.mtl", "newmtl red\nKd 1 0 0\nnewmtl green\nKd 0 1 0\n")]);
  await page.waitForFunction(() => window.__mzViewer.stage.active?.parts.length === 2 && document.querySelector("#progressWrap").hidden);
  const frames = await page.evaluate(async () => {
    const {stage} = window.__mzViewer;
    stage.setSourceUnit(stage.active.id, "mm");
    stage.setGridVisible(false);
    stage.setActiveMaterial("original");
    const frames = [];
    for (const mode of ["orthographic", "perspective"]) {
      stage.setProjection(mode);
      stage.setStandardView("front", false);
      const view = stage.captureCameraView();
      for (const z of mode === "orthographic" ? [20, 10, 8.1, 8, 7.9, 2, -5.9, -6.1, -10, 20] : [20, 8.1, 7.9, 2]) {
        // Move only along the sight line; keep x/y and orientation constant.
        stage.restoreCameraView({ ...view, position: view.position.clone().set(0, 0, z),
          target: view.target.clone().set(0, 0, z - 25) });
        const image = new Image();
        image.src = await stage.captureNextFrame();
        await image.decode();
        const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d");
        ctx.drawImage(image, 0, 0);
        const rgb = [...ctx.getImageData(image.width >> 1, image.height >> 1, 1, 1).data].slice(0, 3);
        const rect = stage.renderer.domElement.getBoundingClientRect();
        const hit = await stage.pick(rect.left + rect.width/2, rect.top + rect.height/2, {exact: true, triangle: true});
        frames.push({mode, z, near: stage.camera.near, far: stage.camera.far, rgb, part: hit?.mesh.name});
      }
    }
    return frames;
  });
  console.table(frames.map(f => ({...f, rgb: f.rgb.join(",")})));
  for (const frame of frames) {
    const red = frame.mode === "orthographic" || frame.z > 8;
    assert(red ? frame.rgb[0] > frame.rgb[1] + 40 : frame.rgb[1] > frame.rgb[0] + 40,
      "unexpected face visibility while crossing geometry: " + JSON.stringify(frame));
    assert.equal(frame.part, red ? "Front" : "Back", "pick must agree with rendering");
    if (frame.mode === "orthographic") {
      assert(frame.near < frame.z - 8 && frame.far > frame.z + 6, "both signed depths must be in view");
    } else {
      assert(frame.near > 0, "perspective must retain a positive near plane");
    }
  }
  assert.deepEqual(errors, []);
  console.log(`PASS: ${frames.length} rendered camera positions with consistent picking`);
} finally {
  await browser.close();
}
