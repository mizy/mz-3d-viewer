import { PageRegistry } from "../geometry/pageRegistry";
import { VolumeLayer } from "../volume/volumeLayer";
import type { GeometryApi } from "../../data";
import * as THREE from "three/webgpu";
import type { PackedCadEdges } from "../geometry/buildEdges";
import { createFramePipeline, type FrameInput, type RenderModel } from "./framePipeline";
import type { GraphicsFrame } from "./frameLoop";
import { isReconstruction, type Reconstruction, type TransparencyMode } from "./framePlan";
import { GeometryPass } from "./geometryPass";
import { OutputPass } from "./outputPass";

/** One viewport owns the passes. Stage retains the scene, models and WebGPU renderer. */
export class ViewportRenderer {
  private readonly geometry: GeometryPass;
  private readonly output: OutputPass;
  private readonly submit: ReturnType<typeof createFramePipeline>;
  readonly volume: VolumeLayer;
  get sources(): GeometryApi { return this.geometry.sources; }
  private readonly extra = new THREE.Box3();
  get bounds(): THREE.Box3 | null {
    const sources = this.geometry.sources.bounds;
    const volume = this.volume.bounds;
    return sources && volume ? this.extra.copy(sources).union(volume) : sources ?? volume;
  }
  private preference: Reconstruction = "auto";
  get reconstruction() { return this.preference; }
  set reconstruction(value: Reconstruction) {
    if (!isReconstruction(value)) throw new RangeError("Unknown reconstruction mode");
    this.preference = value;
  }
  transparencyMode: TransparencyMode = "weighted";
  activeTransparency: TransparencyMode = "sorted";

  constructor(private readonly gpu: THREE.WebGPURenderer, container: THREE.ClippingGroup,
    invalidate: () => void, boundsChanged: () => void) {
    const registry = new PageRegistry();
    this.volume = new VolumeLayer(gpu, invalidate, boundsChanged, registry);
    this.geometry = new GeometryPass(gpu, container, invalidate, {
      registry, changed: boundsChanged,
      prepareVolume: camera => this.volume.prepare(camera, container.clippingPlanes),
      gaussian: (kernels, bounds) => this.volume.createPage(kernels, bounds, container)
    });
    this.output = new OutputPass(gpu);
    this.submit = createFramePipeline({ geometry: this.geometry, output: this.output });
  }

  attachCadBatches(model: RenderModel, added?: readonly THREE.Mesh[]): void {
    this.geometry.attachCadBatches(model, added);
  }

  attachEdgeBatch(model: RenderModel, parts: THREE.Group, packed: PackedCadEdges): void {
    this.geometry.attachEdgeBatch(model, parts, packed);
  }

  remove(model: RenderModel): void {
    this.geometry.remove(model);
  }

  dispose(): void {
    this.output.dispose();
    this.volume.dispose();
    this.geometry.dispose();
  }

  /** @entry Draw and return this frame's work, excluding offscreen pick passes. */
  draw(input: FrameInput): GraphicsFrame {
    const { outputRatio: pixelRatio = input.pixelRatio, route } = input;
    if (this.gpu.getPixelRatio() !== pixelRatio) this.gpu.setPixelRatio(pixelRatio);
    const info = this.gpu.info.render;
    const frameBefore = this.gpu.info.frame;
    const { drawCalls, triangles } = info;
    const volume = this.volume.attach(input.scene);
    const { plan, transparency } = this.submit({ ...input, volume, sources: this.geometry.sources.composition, reconstruction: this.reconstruction }, this.transparencyMode);
    this.activeTransparency = transparency;
    // Starting a demand frame can reset Three's per-frame statistics inside render().
    const reset = this.gpu.info.autoReset && this.gpu.info.frame !== frameBefore;
    const { width: outputWidth, height: outputHeight } = this.gpu.domElement;
    const reconstruction = this.output.method;
    const scale = reconstruction === "native" ? 1 : plan.scale;
    return { width: Math.floor(outputWidth * scale), height: Math.floor(outputHeight * scale), outputWidth, outputHeight,
      reconstruction, volume, reduced: route !== "full",
      budget: plan.budget, load: this.geometry.load(plan),
      drawCalls: info.drawCalls - (reset ? 0 : drawCalls), triangles: info.triangles - (reset ? 0 : triangles) };
  }
}
