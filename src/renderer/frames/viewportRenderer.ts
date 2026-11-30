import * as THREE from "three/webgpu";
import type { CadBatchBuffers } from "../../data/arrays/surface";
import type { DisplayStyle, ModelAppearance } from "../geometry/appearance";
import { CadSurfaceBatches } from "../geometry/cadSurfaceBatches";

type RenderModel = { root: THREE.Object3D; explode: number; format: string; appearance: ModelAppearance };
type FrameInput = { scene: THREE.Scene; camera: THREE.Camera; models: readonly RenderModel[];
  style: DisplayStyle; pixelRatio: number; reduced: boolean };

/** Draw adapter. Its inputs are the current view and model presentation, independent of the input device or tool. */
export class ViewportRenderer {
  readonly batches = new Map<RenderModel, CadSurfaceBatches>();
  constructor(private readonly gpu: THREE.WebGPURenderer, private readonly container: THREE.Object3D) {}

  attach(model: RenderModel, meshes: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[]): void {
    const material = model.appearance.override?.solid ?? model.appearance.highlight;
    const existing = this.batches.get(model);
    if (existing) { existing.append(meshes, material, buffers); return; }
    const batch = new CadSurfaceBatches(model.root, meshes, material, buffers);
    this.batches.set(model, batch);
    this.container.add(batch.group);
  }

  remove(model: RenderModel): void {
    this.batches.get(model)?.dispose();
    this.batches.delete(model);
  }

  /** @entry Draw and return this frame's work, excluding offscreen pick passes. */
  draw({ scene, camera, models, style, pixelRatio, reduced }: FrameInput) {
    if (this.gpu.getPixelRatio() !== pixelRatio) this.gpu.setPixelRatio(pixelRatio);
    const info = this.gpu.info.render;
    const { drawCalls, triangles } = info;
    const toneMapping = this.gpu.toneMapping;
    try {
      // Render the legend and scientific colors in the same display color space.
      if (models.some(model => model.format === "vtp" && model.root.visible && model.appearance.preset === "original")) {
        this.gpu.toneMapping = THREE.NoToneMapping;
      }
      if (style === "edges" || style === "solid") {
        for (const [model, batch] of this.batches) {
          const material = model.appearance.override?.solid;
          if (model.explode === 0 && material) batch.begin(material);
        }
      }
      this.gpu.render(scene, camera);
    } finally {
      this.gpu.toneMapping = toneMapping;
      for (const batch of this.batches.values()) batch.end();
    }
    return { width: this.gpu.domElement.width, height: this.gpu.domElement.height, reduced,
      drawCalls: info.drawCalls - drawCalls, triangles: info.triangles - triangles };
  }
}
