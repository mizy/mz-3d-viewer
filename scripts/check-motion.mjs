import assert from "node:assert/strict";

async function checkFrameBudget(page) {
  const timing = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const mode = stage.graphicsMode;
    const camera = stage.camera;
    const zoom = camera.zoom;
    const next = () => new Promise(resolve => {
      const read = () => { stage.off("render", read); resolve(stage.graphicsFrame); };
      stage.on("render", read);
      stage.requestRender();
    });
    try {
      stage.setGraphicsMode("quality");
      let gpuMs;
      for (let frame = 0; frame < 12; frame++) {
        camera.zoom = zoom * (1 + frame * 0.002);
        camera.updateProjectionMatrix();
        const info = await next();
        if (info.reduced || !Number.isFinite(info.cpuMs)) throw Error("Quality or CPU timing regression");
        gpuMs = info.gpuMs ?? gpuMs;
      }
      stage.setGraphicsMode("performance");
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      const moving = await next();
      await stage.captureNextFrame();
      return { supported: stage.renderer.hasFeature("timestamp-query"), gpuMs,
        reduced: moving.reduced, captured: stage.graphicsFrame.reduced };
    } finally {
      stage.setGraphicsMode(mode);
    }
  });
  console.log("frame budget", timing);
  assert(timing.reduced && !timing.captured);
  if (timing.supported) assert(Number.isFinite(timing.gpuMs));
}

async function checkMotionPixels(page) {
  const diff = await page.evaluate(() => {
    const { stage } = window.__mzViewer;
    const { camera, renderer } = stage;
    const zoom = camera.zoom;
    const canvas = document.createElement("canvas");
    const width = canvas.width = renderer.domElement.width;
    const height = canvas.height = renderer.domElement.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    function capture(reduced) {
      stage.drawFrame(reduced, renderer.getPixelRatio());
      ctx.drawImage(renderer.domElement, 0, 0);
      return ctx.getImageData(0, 0, width, height).data;
    }
    try {
      camera.zoom = zoom * 0.65;
      camera.updateProjectionMatrix();
      const full = capture(false), motion = capture(true);
      let foreground = 0, changed = 0;
      for (let i = 0; i < full.length; i += 4) {
        for (let j = 0; j < 3; j++) {
          if (Math.abs(full[i+j] - full[j]) > 8) { foreground++; break; }
        }
        for (let j = 0; j < 3; j++) {
          if (Math.abs(full[i+j] - motion[i+j]) > 8) { changed++; break; }
        }
      }
      return { foreground, changed };
    } finally {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      stage.drawFrame(false, renderer.getPixelRatio());
    }
  });
  console.log("motion pixels", diff);
  assert(diff.foreground > 100 && diff.changed < diff.foreground * 0.03);
}

async function checkCullingFeedback(page) {
  const result = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const camera = stage.camera;
    const zoom = camera.zoom;
    try {
      camera.zoom = zoom * 6;
      camera.updateProjectionMatrix();
      for (let i = 0; i < 18; i++) {
        stage.drawFrame(true, stage.renderer.getPixelRatio(), true);
        await stage.renderer.backend.device.queue.onSubmittedWorkDone();
      }
      const trials = stage.viewport.geometry.trials.get(stage.active);
      return Array.from(trials.values(), t => ({ settled: t.settled, enabled: t.enabled }));
    } finally {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      stage.drawFrame(false, stage.renderer.getPixelRatio());
    }
  });
  console.log("culling trial", result);
  assert(result.length === 1 && result[0].settled);
}

export async function checkMotion(page) {
  await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    stage.parts.select(null);
    await stage.setDisplayStyle("solid");
    stage.view.fit();
    if (stage.viewport.geometry.motion.size || stage.viewport.geometry.ranges.size) throw Error("Eager motion geometry");
    const camera = stage.camera;
    const zoom = camera.zoom;
    camera.zoom = zoom * 4;
    camera.updateProjectionMatrix();
    stage.drawFrame(true, stage.renderer.getPixelRatio());
    camera.zoom = zoom * 0.65;
    camera.updateProjectionMatrix();
    stage.drawFrame(true, stage.renderer.getPixelRatio());
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  });
  await page.waitForFunction(() => {
    const { stage } = window.__mzViewer;
    return stage.viewport.geometry.motion.get(stage.active)?.triangles && stage.viewport.geometry.ranges.get(stage.active)?.triangles;
  }, null, { timeout: 12000 });
  const results = await page.evaluate(async () => {
    const { stage } = window.__mzViewer;
    const gpu = stage.renderer;
    const mesh = stage.active.parts[0].mesh;
    const original = mesh.geometry, render = gpu.render;
    const queue = gpu.backend.device.queue;
    let indirect = 0;
    gpu.render = function(...args) {
      if (mesh.geometry !== original && mesh.geometry.indirect) indirect++;
      if (mesh.geometry !== original && !mesh.geometry.indirect &&
          (mesh.geometry.index.count !== original.index?.count || mesh.geometry.attributes.position !== original.attributes.position)) {
        throw Error("Direct draw changed source geometry");
      }
      return render.apply(this,args);
    };
    const ratio = gpu.getPixelRatio();
    const camera = stage.camera;
    const rotation = camera.quaternion.clone();
    async function measure(reduced, count) {
      const start = performance.now();
      for (let i = 0; i < count; i++) {
        camera.quaternion.copy(rotation);
        camera.rotateY(Math.sin(i * 0.3) * 0.15);
        stage.drawFrame(reduced, ratio);
        if (mesh.geometry !== original) throw Error("Pick geometry changed");
        await queue.onSubmittedWorkDone();
      }
      return (performance.now() - start) / count;
    }
    try {
      await measure(false, 4);
      await measure(true, 4);
      indirect = 0;
      const times = [];
      for (const reduced of [false,true,true,false]) times.push(await measure(reduced, 32));
      const lod = stage.viewport.geometry.motion.get(stage.active);
      const ranges = stage.viewport.geometry.ranges.get(stage.active);
      async function selection(probe) {
        lod.begin(gpu, probe);
        const commands = mesh.geometry.indirect;
        lod.end();
        return Array.from(new Uint32Array(await gpu.getArrayBufferAsync(commands)));
      }
      const actualDraw = await selection(camera);
      const distant = camera.clone();
      distant.projectionMatrix.elements[5] *= 0.001;
      const coarseDraw = await selection(distant);
      const inside = camera.clone();
      inside.projectionMatrix.elements[15] = 0;
      inside.position.copy(original.boundingSphere.center).applyMatrix4(mesh.matrixWorld);
      inside.updateMatrixWorld(true);
      const fullDraw = await selection(inside);
      const probe = camera.clone();
      async function visible() {
        ranges.begin(gpu, probe);
        const commands = mesh.geometry.indirect;
        ranges.end();
        const draws = new Uint32Array(await gpu.getArrayBufferAsync(commands));
        let indices = 0;
        for (let i = 0; i < draws.length; i += 5) indices += draws[i];
        return indices / 3;
      }
      const onscreen = await visible();
      probe.projectionMatrix.elements[12] += 100 * Math.max(1, probe.far);
      const offscreen = await visible();
      return { times, indirect, actualDraw, coarseDraw, fullDraw, full: (original.index?.count ?? original.attributes.position.count)/3, lod: lod.triangles, onscreen, offscreen };
    } finally {
      gpu.render = render;
      camera.quaternion.copy(rotation);
      stage.drawFrame(false, ratio);
    }
  });
  console.log("motion", results);
  assert.equal(results.indirect, 64);
  assert.deepEqual(results.coarseDraw, [results.lod * 3, 1, 0, 0, 0]);
  assert([results.lod, results.full].includes(results.actualDraw[0] / 3));
  assert.deepEqual(results.fullDraw, [results.full * 3, 1, results.lod * 3, 0, 0]);
  assert(results.lod < results.full / 2);
  assert(results.onscreen > 0 && results.onscreen <= results.full);
  assert.equal(results.offscreen, 0);
  await checkMotionPixels(page);
  await checkCullingFeedback(page);
  await checkFrameBudget(page);
}
