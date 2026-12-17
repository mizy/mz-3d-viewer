import type * as THREE from "three/webgpu";
import { PickScene } from "./pickScene";
import { clonePickCamera, PickPass } from "./pickPass";
import { resolveSurfaceHit, type SurfaceHit } from "./surfaceHit";
import { edgeAt } from "./buildEdges";
export type PickOptions = Readonly<{
  snap?: boolean; exact?: boolean; inspect?: boolean; triangle?: boolean; includeEdges?: boolean;
  /** Keep the body hit at click time if navigation moves the camera during GPU readback. */
  partAtClick?: boolean;
  /** Recover an unsnapped surface point using the camera pose at press time. */
  pointAtPress?: boolean;
}>;
type PickView = {
  camera(): THREE.Camera;
  pixelRatio(): number;
  planes(): THREE.Plane[];
  pickMode(): "body" | "face";
  showEdges(): boolean;
};

/** WebGPU adapter for screen-space pick requests. Input tools consume hits through Stage.pick. */
export class SurfacePicker {
  readonly scene: PickScene;
  private readonly pickPass: PickPass;
  private version = 0;
  constructor(renderer: THREE.WebGPURenderer, private readonly canvas: HTMLCanvasElement, private readonly view: PickView) {
    this.scene = new PickScene(renderer.hasFeature("primitive-index"));
    this.pickPass = new PickPass(renderer, this.scene);
  }
  invalidate(): void { this.version++; }
  setModels(models: Parameters<PickScene["setModels"]>[0]): void {
    this.scene.setModels(models);
    if (!models.length) this.pickPass.dispose();
    this.invalidate();
  }
  dispose(): void {
    this.pickPass.dispose();
    this.scene.dispose();
  }
  async pick(clientX: number, clientY: number, options: PickOptions): Promise<SurfaceHit | null> {
    const viewport = this.canvas.getBoundingClientRect();
    if (viewport.width < 1 || viewport.height < 1) return null;
    const ndcX = (clientX - viewport.left) / viewport.width * 2 - 1;
    const ndcY = 1 - (clientY - viewport.top) / viewport.height * 2;
    if (Math.abs(ndcX) > 1 || Math.abs(ndcY) > 1) return null;

    const camera = this.view.camera();
    const version = this.version;
    const faceMode = options.inspect === true && this.view.pickMode() === "face";
    const edges = (faceMode || options.includeEdges === true) && this.view.showEdges();
    const triangle = options.triangle === true || (faceMode && options.exact !== true);
    const allowPressPose = !options.snap && !triangle && !faceMode && !edges;
    const keepPoint = options.pointAtPress === true && options.exact === true && allowPressPose;
    if (keepPoint) camera.updateWorldMatrix(true, false);
    const hitCamera = keepPoint ? clonePickCamera(camera) : camera;
    const sample = await this.pickPass.pick({
      camera, ndcX, ndcY, version, snap: options.snap, triangle,
      pixelRatio: this.view.pixelRatio(),
      edges,
      keepPressPose: keepPoint || (options.partAtClick === true && !options.exact && allowPressPose),
      prepare: (edges, lineScale) => this.scene.sync(this.view.planes(), edges, lineScale)
    });
    if (sample === null || version !== this.version || camera !== this.view.camera()) return null;
    const entity = this.scene.entity(sample.id);
    if (entity === undefined) return null;
    const line = sample.edgeIndex === null ? undefined : this.scene.edgeLine(sample.id);
    const edge = line === undefined || sample.edgeIndex === null ? null : edgeAt(line, sample.edgeIndex);
    return resolveSurfaceHit(entity, sample, {
      camera: hitCamera, viewport, planes: this.view.planes(), faceMode, edge,
      exact: options.exact === true, snap: options.snap === true
    });
  }
}
