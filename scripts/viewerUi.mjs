/** Open a secondary tool through the floating viewer menu. */
export async function openTool(page, selector, action = "click") {
  const menu = page.locator("#toolsMenu");
  if (!(await menu.isVisible())) await page.locator("#toolsToggle")[action]();
  await menu.locator(selector)[action]();
}

/** Choose a viewport display mode through the dock. */
export async function chooseDisplayMode(page, style) {
  const menu = page.locator("#displayMenu");
  if (!(await menu.isVisible())) await page.locator("#displayBtn").click();
  await menu.locator(`[data-style="${style}"]`).click();
}

/** Measure the mint pivot glyph in a captured GPU frame, in CSS pixels. */
export async function pivotPixels(page, { x, y }, { gpuTarget = false } = {}) {
  return page.evaluate(async ({ x, y, gpuTarget }) => {
    const stage = window.__mzViewer?.stage ?? window.__pkg.viewer.stage;
    const rect = stage.renderer.domElement.getBoundingClientRect();
    const { renderer, camera, scene } = stage;
    const image = new Image();
    image.src = await stage.captureNextFrame();
    await image.decode();
    const scaleX = image.width / rect.width, scaleY = image.height / rect.height;
    const width = Math.ceil(36 * scaleX), height = Math.ceil(36 * scaleY);
    const left = Math.floor((x - rect.left - 18) * scaleX);
    const top = Math.floor((y - rect.top - 18) * scaleY);
    let data;
    if (gpuTarget) {
      // SwiftShader's headless compositor can produce an empty PNG after a real draw.
      // Inspect the same scene and camera at full resolution in an explicit GPU target.
      const { RenderTarget, SRGBColorSpace } = await import("/node_modules/three/build/three.webgpu.js");
      const target = new RenderTarget(image.width, image.height);
      target.texture.colorSpace = SRGBColorSpace;
      const previous = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(target);
        try { renderer.render(scene, camera); }
        finally { renderer.setRenderTarget(previous); }
        data = await renderer.readRenderTargetPixelsAsync(target, left, top, width, height);
      } finally { target.dispose(); }
    } else {
      const ctx = new OffscreenCanvas(width, height).getContext("2d");
      ctx.drawImage(image, -left, -top);
      ({ data } = ctx.getImageData(0, 0, width, height));
    }
    let minX = width, maxX = -1, minY = height, maxY = -1;
    for (let i = 0; i < width * height; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      if (g < 120 || g - r < 16 || g - b < 8 || b - r < 5) continue;
      const px = i % width, py = Math.floor(i / width);
      minX = Math.min(minX, px); maxX = Math.max(maxX, px);
      minY = Math.min(minY, py); maxY = Math.max(maxY, py);
    }
    if (maxX < 0) return null;
    const centerX = rect.left + (left + (minX + maxX + 1) / 2) / scaleX;
    const centerY = rect.top + (top + (minY + maxY + 1) / 2) / scaleY;
    return {
      width: (maxX - minX + 1) / scaleX, height: (maxY - minY + 1) / scaleY,
      offset: Math.hypot(centerX - x, centerY - y)
    };
  }, { x, y, gpuTarget });
}
