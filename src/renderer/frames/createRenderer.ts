import * as THREE from "three/webgpu";

// WebGPURenderer installs a fallback internally. Use its WebGPU backend and standard
// node library directly, with the same renderer interface for the viewer and loaders.
class ViewerRenderer extends THREE.Renderer {
  override library = new THREE.StandardNodeLibrary();
  readonly isWebGPURenderer = true;

  constructor(canvas: HTMLCanvasElement, private readonly pickDevice?: GPUDevice) {
    const options = { canvas, antialias: true, alpha: false };
    super(new THREE.WebGPUBackend({ ...options, device: pickDevice }), options);
  }
  override async dispose(): Promise<void> {
    await super.dispose();
    this.pickDevice?.destroy();
  }
}

async function nativePickDevice(): Promise<GPUDevice | undefined> {
  // Three r187 does not request primitive-index itself. Preserve the adapter's other standard
  // features (notably compressed textures) when supplying our own device.
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter?.features.has("primitive-index")) return undefined;
  const features = Array.from(adapter.features).filter(name => !name.startsWith("chromium-"));
  return adapter.requestDevice({ requiredFeatures: features as GPUFeatureName[] });
}

export class WebGPUUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("WebGPU is unavailable. Use a WebGPU-capable browser with graphics acceleration enabled.", { cause });
    this.name = "WebGPUUnavailableError";
  }
}

/** @entry Create a viewer renderer using the WebGPU backend. */
export async function createRenderer(canvas: HTMLCanvasElement): Promise<THREE.WebGPURenderer> {
  if (globalThis.navigator?.gpu === undefined) throw new WebGPUUnavailableError();
  const device = await nativePickDevice().catch(() => undefined);
  const renderer = new ViewerRenderer(canvas, device);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  try {
    await renderer.init();
    return renderer;
  } catch (error) {
    device?.destroy();
    throw new WebGPUUnavailableError(error);
  }
}
