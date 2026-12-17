import * as THREE from "three/webgpu";
import type { PickScene } from "./pickScene";

type PickPassRequest = Readonly<{
  camera: THREE.Camera;
  ndcX: number;
  ndcY: number;
  pixelRatio: number;
  /** Bumped whenever scene geometry, visibility or clipping changes. */
  version: number;
  prepare: (edges: boolean, lineScale: number) => void;
  edges: boolean;
  keepPressPose: boolean;
  triangle?: boolean;
  snap?: boolean;
}>;

export type PickSample = Readonly<{
  id: number;
  instanceIndex: number;
  triangleIndex: number | null;
  edgeIndex: number | null;
  ndcX: number;
  ndcY: number;
  viewZ: number;
}>;

type PickRenderState = Readonly<{
  version: number;
  edges: boolean;
  worldMatrix: THREE.Matrix4;
  projectionMatrix: THREE.Matrix4;
}>;

/** @entry Sample a cached WebGPU ID buffer. The same pixel carries view depth. */
export class PickPass {
  private target: THREE.RenderTarget | null = null;
  private detailTarget: THREE.RenderTarget | null = null;
  private rendered: PickRenderState | null = null;
  private readonly clearColor = new THREE.Color();
  private readonly size = new THREE.Vector2();

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly pickScene: PickScene
  ) {}

  async pick(request: PickPassRequest): Promise<PickSample | null> {
    // Use the inspection resolution even while navigation scales the visible canvas.
    this.renderer.getSize(this.size);
    const width = Math.floor(this.size.x * request.pixelRatio);
    const height = Math.floor(this.size.y * request.pixelRatio);
    if (width < 1 || height < 1) return null;
    request.camera.updateWorldMatrix(true, false);
    const target = this.ensureTarget(width, height);
    let rendered = this.rendered;
    if (!rendered || rendered.version !== request.version || rendered.edges !== request.edges ||
        !matchesCamera(rendered, request.camera)) {
      request.prepare(request.edges, request.pixelRatio / this.renderer.getPixelRatio());
      this.draw(this.pickScene.scene, request.camera, target);
      rendered = this.rendered = {
        version: request.version,
        edges: request.edges,
        worldMatrix: request.camera.matrixWorld.clone(),
        projectionMatrix: request.camera.projectionMatrix.clone()
      };
    }

    const x = clampPixel((request.ndcX + 1) * width / 2, width);
    const y = clampPixel((1 - request.ndcY) * height / 2, height);
    const [id, instanceIndex, viewZ, triangle] = await this.read(target, x, y);
    if (id === 0 || !this.isCurrent(rendered, request, target)) return null;

    const pixelX = (x + 0.5) * 2 / width - 1;
    const pixelY = 1 - (y + 0.5) * 2 / height;
    const edgeIndex = triangle < 0 ? -triangle - 1 : null;
    let triangleIndex = triangle > 0 ? triangle - 1 : null;
    if ((request.snap === true || request.triangle === true) && triangleIndex === null && edgeIndex === null) {
      triangleIndex = await this.pickTriangle(request.camera, { id, instanceIndex, pixelX, pixelY, width, height });
      if (!this.isCurrent(rendered, request, target)) return null;
    }
    return { id, instanceIndex, triangleIndex, edgeIndex, ndcX: pixelX, ndcY: pixelY, viewZ };
  }

  dispose(): void {
    this.target?.dispose();
    this.detailTarget?.dispose();
    this.target = null;
    this.detailTarget = null;
    this.rendered = null;
  }

  private ensureTarget(width: number, height: number): THREE.RenderTarget {
    const current = this.target;
    if (current !== null && current.width === width && current.height === height) return current;
    current?.dispose();
    this.target = createTarget(width, height);
    this.rendered = null;
    return this.target;
  }

  private isCurrent(rendered: PickRenderState, request: PickPassRequest, target: THREE.RenderTarget): boolean {
    // WebGPU queues the pixel copy before awaiting readback. A later draw with different
    // edge settings can reuse the texture without invalidating the copy already in flight.
    if (this.target !== target || this.rendered?.version !== rendered.version) return false;
    if (request.keepPressPose) return true;
    request.camera.updateWorldMatrix(true, false);
    return matchesCamera(rendered, request.camera);
  }

  private async pickTriangle(camera: THREE.Camera, pixel: {
    id: number; instanceIndex: number; pixelX: number; pixelY: number; width: number; height: number;
  }): Promise<number | null> {
    const { id, instanceIndex, pixelX, pixelY, width, height } = pixel;
    if (!this.pickScene.prepareDetail(id)) return null;
    const target = this.detailTarget ??= createTarget(1, 1);
    try {
      const cropped = clonePickCamera(camera);
      // Crop clip space to the same drawing-buffer pixel without changing the source camera.
      cropped.projectionMatrix.premultiply(new THREE.Matrix4().set(
        width, 0, 0, -pixelX * width,
        0, height, 0, -pixelY * height,
        0, 0, 1, 0,
        0, 0, 0, 1
      ));
      cropped.projectionMatrixInverse.copy(cropped.projectionMatrix).invert();
      this.draw(this.pickScene.detailScene, cropped, target);
    } finally {
      this.pickScene.clearDetail();
    }
    const [hitId, hitInstance, , triangle] = await this.read(target, 0, 0);
    return hitId === id && hitInstance === instanceIndex && triangle !== 0 ? triangle - 1 : null;
  }

  private async read(target: THREE.RenderTarget, x: number, y: number): Promise<Float32Array> {
    const bytes = await this.renderer.readRenderTargetPixelsAsync(target, x, y, 1, 1);
    return new Float32Array(bytes.buffer, bytes.byteOffset, 4);
  }

  private draw(scene: THREE.Scene, camera: THREE.Camera, target: THREE.RenderTarget): void {
    const renderer = this.renderer;
    const previousTarget = renderer.getRenderTarget();
    const previousAlpha = renderer.getClearAlpha();
    const previousAutoClear = renderer.autoClear;
    renderer.getClearColor(this.clearColor);
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = true;
      renderer.render(scene, camera);
    } finally {
      renderer.setClearColor(this.clearColor, previousAlpha);
      renderer.autoClear = previousAutoClear;
      renderer.setRenderTarget(previousTarget);
    }
  }
}

// Three r186/187 copies the projection but omits its depth convention. Otherwise
// the renderer rebuilds the projection on first draw, losing the one-pixel crop.
export function clonePickCamera(camera: THREE.Camera): THREE.Camera {
  return Object.assign(camera.clone(), { _reversedDepth: camera.reversedDepth });
}

function matchesCamera(rendered: PickRenderState, camera: THREE.Camera): boolean {
  return rendered.worldMatrix.equals(camera.matrixWorld) && rendered.projectionMatrix.equals(camera.projectionMatrix);
}

function createTarget(width: number, height: number): THREE.RenderTarget {
  return new THREE.RenderTarget(width, height, {
    type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true, stencilBuffer: false, samples: 0
  });
}

function clampPixel(value: number, size: number): number {
  return Math.min(size - 1, Math.max(0, Math.floor(value)));
}
