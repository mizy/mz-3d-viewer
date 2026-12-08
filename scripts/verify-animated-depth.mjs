/** Browser regression: a bone moves geometry toward and beyond the rest-pose clipping planes. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6) ?? "http://localhost:5173/";
const browser = await chromium.launch({ channel: "chrome", headless: true, args: chromeGpuArgs });
try {
  const page = await browser.newPage({ viewport: { width: 720, height: 600 }, reducedMotion: "reduce" });
  await page.goto(url);
  const result = await page.evaluate(async () => {
    document.body.replaceChildren();
    const canvas = document.createElement("canvas");
    canvas.style.width = "640px";
    canvas.style.height = "480px";
    document.body.append(canvas);
    const { createModelViewer } = await import("/src/lib/index.ts");
    const T = await import("/node_modules/three/build/three.webgpu.js");
    const viewer = await createModelViewer(canvas, { edges: false });
    const s = viewer.stage;
    const meshGeometry = new T.BoxGeometry(16, 16, 8);
    const count = meshGeometry.getAttribute("position").count;
    const morph = new Float32Array(count * 3);
    for (let i=0; i<count; i++) morph[i*3+2] = 12;
    meshGeometry.morphTargetsRelative = true;
    meshGeometry.morphAttributes.position = [new T.Float32BufferAttribute(morph, 3)];
    const indices = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) weights[i * 4] = 1;
    meshGeometry.setAttribute("skinIndex", new T.Uint16BufferAttribute(indices,4));
    meshGeometry.setAttribute("skinWeight", new T.Float32BufferAttribute(weights,4));
    const mesh = new T.SkinnedMesh(meshGeometry, new T.MeshBasicMaterial({color: 0x31fe54}));
    const bone = new T.Bone();
    mesh.add(bone);
    mesh.bind(new T.Skeleton([bone]));
    const scene = new T.Group();
    scene.add(mesh);
    s.setGridVisible(false);
    s.addModel({ root: scene, format: "gltf", sourceUnit: {label:"mm",mmPerUnit:1} }, "Reaching joint");
    s.setActiveMaterial("original");
    const cases = [];
    for (const mode of ["perspective","orthographic"]) {
      s.setProjection(mode);
      s.setViewDirection([0,0,1],false);
      bone.position.z = 0;
      mesh.morphTargetInfluences[0] = 0;
      await s.captureNextFrame();
      const {near,far} = s.camera;
      for (const [z,m] of [[16,0],[-22,0],[0,0],[0,1],[0,-.5]]) {
        bone.position.z = z;
        mesh.morphTargetInfluences[0] = m;
        const image = new Image(); image.src = await s.captureNextFrame(); await image.decode();
        const frame = new OffscreenCanvas(image.width,image.height).getContext("2d");
        frame.drawImage(image,0,0);
        const rgb = Array.from(frame.getImageData(image.width>>1,image.height>>1,1,1).data);
        const d = s.camera.position.z-z-12*m;
        cases.push({mode,z,m,d,near:s.camera.near,far:s.camera.far,restNear:near,restFar:far,rgb});
      }
    }
    viewer.dispose();
    return cases;
  });
  for (const record of result) {
    const {near,far,d,rgb} = record;
    assert(near < d - 3.99 && far > d + 3.99, "complete posed geometry must be in depth range " + JSON.stringify(record));
    assert(rgb[1] > 120 && rgb[1] > rgb[0]+50 && rgb[1] > rgb[2]+50, "posed face must actually render " + JSON.stringify(record));
  }

  assert(result.some(r => r.z>0 && r.d<r.restNear) && result.some(r=>r.z<0 && r.d>r.restFar));
  console.log("Animated depth: 10 rendered cases passed (two projections, bone motion, rest, and signed morph weights)");
} finally {
  await browser.close();
}
