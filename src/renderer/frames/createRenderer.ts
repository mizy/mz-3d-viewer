import * as THREE from "three/webgpu";

// WebGPURenderer installs a fallback internally. Use its WebGPU backend and standard
// node library directly, with the same renderer interface for the viewer and loaders.
class ViewerRenderer extends THREE.Renderer {
  override library = new THREE.StandardNodeLibrary();
  readonly isWebGPURenderer = true;
  private inManualFrame = false;

  // Three r186 starts this clock in init(); r187 starts it on render/compute.
  // setAnimationLoop(null) removes the user callback but leaves the clock running in both.
  private get clock() {
    return (this as unknown as { _animation: { start(): void; stop(): void } })._animation;
  }

  constructor(canvas: HTMLCanvasElement, private readonly pickDevice?: GPUDevice) {
    // Renderer selects float depth attachments and projection; the backend reverses
    // depth tests and polygon offsets. Keep both in sync for scene and ID passes.
    const options = { canvas, antialias: true, alpha: false, reversedDepthBuffer: true };
    super(new THREE.WebGPUBackend({ ...options, device: pickDevice }), options);
  }
  override async init(): Promise<this> {
    const first = !this.initialized;
    await super.init();
    if (first && !this.getAnimationLoop()) this.clock.stop();
    return this;
  }

  private manualFrame<T>(draw: () => T): T {
    if (!this.initialized || this.inManualFrame || this.getAnimationLoop() || this.xr.isPresenting) return draw();
    this.inManualFrame = true;
    try {
      // Advance Three's node frame once, including all nested outline/scene passes.
      this.clock.start();
      return draw();
    } finally {
      this.inManualFrame = false;
      if (!this.getAnimationLoop()) this.clock.stop();
    }
  }

  override render(scene: THREE.Object3D, camera: THREE.Camera): void {
    this.manualFrame(() => super.render(scene, camera));
  }

  override compute(...args: Parameters<THREE.Renderer["compute"]>): ReturnType<THREE.Renderer["compute"]> {
    return this.manualFrame(() => super.compute(...args));
  }

  override async setAnimationLoop(callback: Parameters<THREE.Renderer["setAnimationLoop"]>[0]): Promise<void> {
    if (!this.initialized) await this.init();
    if (callback && !this.getAnimationLoop() && !this.inManualFrame && !this.xr.isPresenting) this.clock.start();
    const result = super.setAnimationLoop(callback);
    if (!callback && !this.inManualFrame && !this.xr.isPresenting) this.clock.stop();
    return result;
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
  if (!adapter) return undefined;
  const features = Array.from(adapter.features).filter(name => !name.startsWith("chromium-"));
  const maxBufferSize = Math.min(adapter.limits.maxBufferSize, 1024 ** 3);
  return adapter.requestDevice({ requiredFeatures: features as GPUFeatureName[], requiredLimits: { maxBufferSize } });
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
