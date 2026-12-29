import * as THREE from "three/webgpu";
import type { FramePlan } from "./framePlan";
import { FrameTiming } from "./frameTiming";
import { createFrameScheduler } from "./frameScheduler";
import { budgetPixelRatio, type BudgetRoute, type FrameBudget, type FrameLoad } from "./frameBudget";
import { NavigationQuality, type GraphicsMode } from "./navigationQuality";

export type GraphicsFrame = Readonly<{
  outputWidth?: number; outputHeight?: number; reconstruction?: FramePlan["reconstruction"]; volume?: FramePlan["volume"];
  cpuMs?: number; gpuMs?: number;
  budget?: FrameBudget; load?: FrameLoad;
  width: number; height: number; drawCalls: number; triangles: number; reduced: boolean;
}>;

type FrameCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;
type FrameHost = {
  camera(): FrameCamera;
  target(): THREE.Vector3;
  hasVisibleGeometry(): boolean;
  playing(): boolean;
  update(now: number): void;
  draw(reduced: boolean, pixelRatio: number, interactive: boolean, route: BudgetRoute): GraphicsFrame;
  afterDraw(): void;
};

/** @entry Own frame invalidation, motion quality, resolution and full-quality capture for one canvas. */
export class FrameLoop {
  private readonly timing = new FrameTiming();
  private readonly captures: { resolve(url: string): void; reject(reason: unknown): void }[] = [];
  private needsRender = true;
  private readonly frames: ReturnType<typeof createFrameScheduler>;
  private disposed = false;
  private readonly navigationQuality = new NavigationQuality(() => this.invalidate());
  fullPixelRatio = 1;
  private minimumRatio = 0;
  private previousMotion = false;
  private lastGraphicsFrame: GraphicsFrame | null = null;
  private lastCamera: FrameCamera | null = null;
  private readonly lastPosition = new THREE.Vector3();
  private readonly lastRotation = new THREE.Quaternion();
  private lastZoom = 1;

  constructor(private readonly renderer: THREE.WebGPURenderer, private readonly host: FrameHost) {
    this.frames = createFrameScheduler(renderer.domElement, () => this.renderFrame());
  }

  request(): void { this.frames.request(); }
  resetMotion(): void {
    this.lastCamera = null;
    this.previousMotion = false;
    this.navigationQuality.reset();
  }

  get graphicsMode(): GraphicsMode { return this.navigationQuality.mode; }

  get isNavigationReduced(): boolean { return this.navigationQuality.reduced; }

  get graphicsFrame(): GraphicsFrame | null { return this.lastGraphicsFrame; }

  /** @entry Set viewport graphics quality for subsequent frames. */
  setGraphicsMode(mode: GraphicsMode): void {
    if (mode === this.graphicsMode) return;
    this.previousMotion = false;
    this.navigationQuality.reset();
    this.navigationQuality.mode = mode;
    this.invalidate();
  }

  invalidate(): void {
    this.needsRender = true;
    this.frames.request();
  }

  resize(width: number, height: number): void {
    this.invalidate();
    this.minimumRatio = 1 / Math.min(width, height);
    const deviceRatio = Math.min(window.devicePixelRatio, window.matchMedia("(pointer: coarse)").matches ? 1.5 : 2);
    this.fullPixelRatio = Math.max(this.minimumRatio, deviceRatio);
    this.resetMotion();
    this.renderer.setDrawingBufferSize(width, height, this.fullPixelRatio);
  }

  /** Captures the very next rendered frame. Reading the canvas after the frame is what makes this reliable on WebGPU. */
  captureNextFrame(): Promise<string> {
    if (this.disposed) return Promise.reject(new Error("Viewer disposed"));
    return new Promise<string>((resolve, reject) => {
      this.captures.push({ resolve, reject });
      this.frames.request(true);
    });
  }

  private renderFrame(): void {
    const now = performance.now();
    this.host.update(now);
    if (!this.needsRender && !this.captures.length) {
      if (!this.isNavigationReduced) this.navigationQuality.reset();
      return;
    }
    this.needsRender = false;

    const moved = this.trackCameraMotion() || this.host.playing();
    const requests = this.captures.length ? this.captures.splice(0) : null;
    const previous = this.lastGraphicsFrame;
    const gpuMs = this.timing.takeGpuSample(now, this.navigationQuality.route);
    if (this.host.hasVisibleGeometry()) {
      const sample = this.previousMotion && previous ? {
        cpuMs: this.timing.cpuMs, gpuMs, drawCalls: previous.drawCalls, load: previous.load
      } : undefined;
      this.navigationQuality.update(now, moved && !requests, sample);
    } else this.navigationQuality.reset();
    const route = requests ? "full" : this.navigationQuality.route;
    const reduced = route !== "full";
    const ratio = Math.max(this.minimumRatio, budgetPixelRatio(this.fullPixelRatio, route, this.navigationQuality.pixelBaseline));
    this.previousMotion = false;
    try {
      const frame = this.timing.measure(this.renderer, moved && !requests,
        () => this.host.draw(reduced, ratio, !requests, route), route);
      this.previousMotion = moved && !requests;
      this.lastGraphicsFrame = { ...frame, cpuMs: this.timing.cpuMs, gpuMs: this.timing.recentGpuMs(now, route) };
      // Check the next animation tick without forcing a draw. Sparse inputs are not slow frames.
      if (moved && this.graphicsMode === "auto" && !this.isNavigationReduced) this.frames.request();
      this.host.afterDraw();
      if (requests) {
        const dataUrl = this.renderer.domElement.toDataURL("image/png");
        for (const request of requests) request.resolve(dataUrl);
        if (this.isNavigationReduced) this.invalidate();
      }
    } catch (error) {
      if (!requests) throw error;
      for (const request of requests) request.reject(error);
    }
  }

  private trackCameraMotion(): boolean {
    const camera = this.host.camera();
    const { position, quaternion, zoom } = camera;
    // A controller's damping can keep changing its floating-point pose after the last
    // visible step. Ignore subpixel drift so the restore frame doesn't prolong navigation.
    const translationEpsilon = Math.max(1e-6, position.distanceTo(this.host.target()) * 1e-5);
    const moved = camera === this.lastCamera &&
      (position.distanceToSquared(this.lastPosition) > translationEpsilon ** 2 ||
       Math.abs(quaternion.dot(this.lastRotation)) < 1 - 1e-10 ||
       Math.abs(zoom - this.lastZoom) > zoom * 1e-5);
    this.lastCamera = camera;
    this.lastPosition.copy(position);
    this.lastRotation.copy(quaternion);
    this.lastZoom = zoom;
    return moved;
  }

  dispose(): void {
    this.disposed = true;
    this.navigationQuality.reset();
    this.frames.dispose();
    for (const request of this.captures.splice(0)) request.reject(new Error("Viewer disposed"));
  }
}
